Cursor Profiles
---------------

.. uml::

    skinparam style strictuml
    hide footbox
    title Cursor profile workflow

    actor User

    box "Client-side" #EDEDED
            participant Frontend
    end box

    box "Server-side" #lightblue
        participant Backend
    end box

    User -> Frontend: Open image
    activate Frontend
    Frontend -> Backend : 1. OPEN_FILE
    activate Backend
    Frontend <-- Backend : 2. OPEN_FILE_ACK
    Frontend -> Backend : 3. ADD_REQUIRED_TILES
    Frontend <-- Backend : 4. RASTER_TILE_DATA
    deactivate Backend
    User <-- Frontend: Displays image
    deactivate Frontend

    User -> Frontend: Set cursor position
    activate Frontend
    Frontend -> Backend : 5. SET_CURSOR
    activate Backend
    Frontend -> Backend : 6. SET_SPATIAL_REQUIREMENTS
    Frontend <--[#red] Backend : <font color="red">7. SPATIAL_PROFILE_DATA [Check 1]</font>
    deactivate Backend
    User <-- Frontend: Displays spatial profile
    deactivate Frontend

    User -> Frontend: Request spectral profile
    activate Frontend
    Frontend -> Backend : 8. SET_SPECTRAL_REQUIREMENTS
    activate Backend
    Frontend <--[#red] Backend : <font color="red">9. SPECTRAL_PROFILE_DATA [Check 2]</font>
    deactivate Backend
    User <-- Frontend: Displays spectral profile
    deactivate Frontend

    User -> Frontend: Move cursor
    activate Frontend
    Frontend -> Backend : 10. SET_CURSOR
    activate Backend
    Frontend <--[#red] Backend : <font color="red">11. SPATIAL_PROFILE_DATA and SPECTRAL_PROFILE_DATA [Check 3]</font>
    deactivate Backend
    User <-- Frontend: Displays both profiles
    deactivate Frontend

How the tests read a profile
~~~~~~~~~~~~~~~~~~~~~~~~~~~~

A profile arrives as the bytes of a float array: ``raw_values_fp32`` for a spatial profile, and
``raw_values_fp32`` or ``raw_values_fp64`` for a spectral one. The tests decode them the way the frontend
does and check the values, not the bytes: a NaN read from a FITS file and a NaN the backend writes
itself are both NaN, but their bytes differ.

The expected values are the image's own pixels, read from the FITS files, and are compared exactly:
a cursor profile passes pixel values through unchanged. Where a profile is too long to write out, it
is checked against its length, the exact runs of NaN values, the sum of the other values and the sum of
each of them times its index, both in index order, and a few values written out in full. So a value
which moves is caught even where no value is written out.

Every response is collected until all the expected messages have arrived, then for 500 ms more, so
that a message sent twice is caught. The response must hold exactly the expected number of
SPATIAL_PROFILE_DATA, and SPECTRAL_PROFILE_DATA, partial or final, only for the requested coordinates.
A request which should draw no reply has to have been sent: a client which could not send it would
otherwise pass. The connection must also still be open at the end of the 500 ms, since a backend
which closed it would send nothing too.

Behaviour of the backend which the tests rely on:

   - The cursor pixel is the cursor point with each coordinate rounded half away from zero
     (``PointXy::ToIndex``), so 49.5 is pixel 50, and -0.49 is still pixel 0.

   - SET_CURSOR is answered only when the point has moved (``Frame::SetCursor``), and not at all when
     the pixel is outside the image.

   - Before any spatial requirements are set, SPATIAL_PROFILE_DATA carries the cursor value only.

   - A spatial profile's ``start``, ``end`` and ``mip`` are the requested ones. Without ``end``, the
     profile runs to the end of the axis.

   - At ``mip`` >= 2, an image without a mipmap dataset is decimated: each block of 2 * mip pixels
     becomes the pair of its lowest and highest value, in the order they occur.

   - Once spectral requirements are set, every move of the cursor draws a spectral profile as well,
     without the requirements being sent again. Each requested coordinate gets its own
     SPECTRAL_PROFILE_DATA, and only the last message of one reports progress = 1.

CURSOR_SPATIAL_PROFILE
~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/CURSOR_SPATIAL_PROFILE.test.ts>`__.

This test verifies the cursor spatial profiles of an image whose every pixel is known:
``qa_xyProfiler.fits`` is 100 x 100 pixels of 0, with 1 at (0, 0), (50, 50) and (99, 99). The x profile
at a cursor is the cursor's row, and the y profile its column.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE**

   .. code-block:: protobuf

     directory = "set_QA"
     file = "qa_xyProfiler.fits"
     hdu = "0"
     file_id = 0
     render_mode = RASTER

2. Backend returns: **OPEN_FILE_ACK** and **REGION_HISTOGRAM_DATA**

:red-text:`Check 1:` OPEN_FILE_ACK.success = True and OPEN_FILE_ACK.file_info.name = "qa_xyProfiler.fits"

3. Frontend sends: **ADD_REQUIRED_TILES** for tile 0, and the backend returns **RASTER_TILE_DATA**: the
   backend reads the cursor value from the image it has loaded, so the image is rendered first

4. Frontend sends: **SET_CURSOR** ``point = {x: 51, y: 51}``, before any spatial requirements

:red-text:`Check 2:` one SPATIAL_PROFILE_DATA within 3000 ms, with file_id = 0, region_id = 0, x = 51,
y = 51, channel = 0, stokes = 0, value = 0, and no profiles

5. Frontend sends: **SET_SPATIAL_REQUIREMENTS**

   .. code-block:: protobuf

     file_id = 0
     region_id = 0
     spatial_profiles = [{coordinate: "x", start: 0, end: 100, mip: 1},
                         {coordinate: "y", start: 0, end: 100, mip: 1}]

:red-text:`Check 3:` one SPATIAL_PROFILE_DATA for the current cursor, with an x and a y profile, each
with start = 0, end = 100, mip = 1, and the values of row 51 and column 51

6. Frontend sends: **SET_CURSOR** at each of these points in turn

   .. code-block:: protobuf

     {x: 50, y: 50}, {x: 49.5, y: 49.5}, {x: 49.5, y: 50.49}, {x: 50.49, y: 49.5}, {x: 50.49, y: 50.49}
     {x: 0, y: 0}, {x: 0, y: 99}, {x: 99, y: 0}, {x: 99, y: 99}
     {x: -0.49, y: -0.49}, {x: 99.49, y: 99.49}

:red-text:`Check 4:` for each point, one SPATIAL_PROFILE_DATA within 3000 ms for the pixel the point
rounds to: (50, 50) for the first five, the corner itself for the next four, and (0, 0) and (99, 99) for
the last two. x, y, value and both profiles are those of that pixel

7. Frontend sends: **SET_CURSOR** at ``{x: 99.5, y: 50}``, ``{x: 50, y: -0.5}`` and ``{x: 200, y: 200}``,
   which round to pixels outside the image

:red-text:`Check 5:` no message within 500 ms of each, and the backend still answers
FILE_LIST_REQUEST

8. Frontend sends: **SET_CURSOR** ``{x: 50, y: 50}``, then the same again

:red-text:`Check 6:` one SPATIAL_PROFILE_DATA for pixel (50, 50) for the first, and no message within
500 ms of the second: the cursor has not moved

9. Frontend sends: **SET_SPATIAL_REQUIREMENTS** for part of each axis, as the frontend does when the
   view shows part of the image

   .. code-block:: protobuf

     spatial_profiles = [{coordinate: "x", start: 40, end: 60, mip: 1},
                         {coordinate: "y", start: 45, end: 55, mip: 1}]

:red-text:`Check 7:` one SPATIAL_PROFILE_DATA, whose x profile is pixels 40 to 59 of row 50 and whose
y profile is pixels 45 to 54 of column 50, each with the requested start, end and mip

10. Frontend sends: **SET_SPATIAL_REQUIREMENTS** at mip 2, as the frontend does when the view is
    zoomed out

    .. code-block:: protobuf

      spatial_profiles = [{coordinate: "x", start: 0, end: 100, mip: 2},
                          {coordinate: "y", start: 40, end: 60, mip: 2}]

:red-text:`Check 8:` one SPATIAL_PROFILE_DATA with the requested start, end and mip, whose profiles hold
the lowest and highest value of each block of 4 pixels, in the order they occur: 50 values for x and
10 for y

CURSOR_SPATIAL_PROFILE_NaN
~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/CURSOR_SPATIAL_PROFILE_NaN.test.ts>`__.

This test verifies cursor spatial profiles which cross NaN pixels. ``M17_SWex.fits`` is a 640 x 800 x 25
cube in which more than half of every channel is NaN. The expected values are those of channel 0 of the
file.

1. Frontend sends: **CLOSE_FILE**, **OPEN_FILE** for ``M17_SWex.fits``, and **ADD_REQUIRED_TILES** for
   tile 0

:red-text:`Check 1:` OPEN_FILE_ACK.success = True, OPEN_FILE_ACK.file_info.name = "M17_SWex.fits", and
RASTER_TILE_DATA arrives

2. Frontend sends: **SET_CURSOR** ``{x: 321, y: 401}``, then **SET_SPATIAL_REQUIREMENTS** for x and y at
   mip 1

:red-text:`Check 2:` the first SPATIAL_PROFILE_DATA carries value = -0.0031492840498685837 and no
profiles; the second carries the x profile of row 401 (640 values, 184 NaN) and the y profile of
column 321 (800 values, 275 NaN)

3. Frontend sends: **SET_CURSOR** ``{x: 314, y: 393}`` and then ``{x: 596, y: 292}``

:red-text:`Check 3:` for each, one SPATIAL_PROFILE_DATA within 3000 ms with x, y, channel = 0,
stokes = 0 and:

   - (314, 393): value = -0.004026404581964016; the x profile is NaN at 0–91 and 548–639, the y profile
     at 0–137 and 663–799

   - (596, 292): value = NaN; the x profile is NaN at 0–86 and 553–639, and the y profile is NaN from
     end to end

   - each profile's finite values, and each of them times its index, add up to the sums read from the
     file; a few values match it exactly; and each profile holds the cursor value where it crosses the
     cursor

CURSOR_SPATIAL_HDF5_MIP
~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/CURSOR_SPATIAL_HDF5_MIP.test.ts>`__.

This test asks for cursor profiles of ``M17_SWex.hdf5`` at mips that are not a power of two. The file stores averaged images for powers of two only.

:red-text:`Check 1:` **SET_SPATIAL_REQUIREMENTS** for the x profile at mip 3, 6 and 12 returns **SPATIAL_PROFILE_DATA** with ``mip = 2`` and the values of the profile at mip 2

CURSOR_SPECTRAL_PROFILE
~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/CURSOR_SPECTRAL_PROFILE.test.ts>`__.

This test verifies cursor spectral profiles of the same 640 x 800 x 25 cube in two formats,
``M17_SWex.image`` and ``M17_SWex.hdf5``. The backend reads a CASA image channel by channel, but an
HDF5 file from the dataset the converter stores with the spectral axis first, so the two are separate
paths which have to give the same profile. The expected values are read from ``src/test/fixtures/cursor-profiles.json``, generated from ``M17_SWex.fits``.

Each file is opened in turn, as file 0 after **CLOSE_FILE**, and goes through these steps:

1. Frontend sends: **OPEN_FILE** and **ADD_REQUIRED_TILES** for tile 0

:red-text:`Check 1:` OPEN_FILE_ACK.success = True with the file's name, and RASTER_TILE_DATA arrives

2. Frontend sends: **SET_CURSOR** ``{x: 316, y: 401}``, then **SET_SPECTRAL_REQUIREMENTS**

   .. code-block:: protobuf

     file_id = 0
     region_id = 0
     spectral_profiles = [{coordinate: "z", stats_types: [Sum]}]

:red-text:`Check 2:` within 3000 ms:

   - SPATIAL_PROFILE_DATA.value = -0.000994455418549478, the pixel's value in channel 0

   - SPECTRAL_PROFILE_DATA with file_id = 0, region_id = 0, stokes = 0, one profile with
     coordinate = "z" and stats_type = Sum, whose 25 values are the pixel's value in each channel.
     Any partial message before it reports a progress below 1 which never falls

3. Frontend sends: **SET_CURSOR** ``{x: 106, y: 135}``, a pixel which is NaN in every channel, without
   sending the spectral requirements again

:red-text:`Check 3:` within 3000 ms, SPATIAL_PROFILE_DATA with value = NaN, and SPECTRAL_PROFILE_DATA
whose 25 values are all NaN

4. Frontend sends: **SET_CURSOR** ``{x: -10, y: -10}``, outside the image

:red-text:`Check 4:` neither SPATIAL_PROFILE_DATA nor SPECTRAL_PROFILE_DATA, nor any other message,
within 500 ms, and the connection is still open

CURSOR_SPECTRAL_PROFILE_NaN
~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/CURSOR_SPECTRAL_PROFILE_NaN.test.ts>`__.

This test verifies cursor spectral profiles which mix NaN and finite channels, in each Stokes.
``HH211_IQU`` is a 1049 x 1049 cube of 5 channels in Stokes I, Q and U, opened as ``HH211_IQU.fits`` and
as ``HH211_IQU.hdf5``. At the cursor the first two channels are NaN in every Stokes. The expected values
were read from ``HH211_IQU.fits``.

Each file is opened in turn, as file 0 after **CLOSE_FILE**, and goes through these steps:

1. Frontend sends: **OPEN_FILE** and **ADD_REQUIRED_TILES** for tile 0

:red-text:`Check 1:` OPEN_FILE_ACK.success = True with the file's name, and RASTER_TILE_DATA arrives

2. Frontend sends: **SET_CURSOR** ``{x: 1006, y: 478}``, then **SET_SPECTRAL_REQUIREMENTS** for the
   current Stokes and for Q and U, which the frontend asks for when the spectral profiler is set to a
   Stokes other than the image's current one

   .. code-block:: protobuf

     file_id = 0
     region_id = 0
     spectral_profiles = [{coordinate: "z", stats_types: [Sum]},
                          {coordinate: "Qz", stats_types: [Sum]},
                          {coordinate: "Uz", stats_types: [Sum]}]

:red-text:`Check 2:` within 3000 ms:

   - SPATIAL_PROFILE_DATA with channel = 0, stokes = 0 and value = NaN

   - one SPECTRAL_PROFILE_DATA per coordinate, each with file_id = 0, region_id = 0, stokes = 0 (the
     Stokes the image is showing, not the one the profile is in), one profile with stats_type = Sum,
     and these values:

     .. code-block:: protobuf

       z:  [NaN, NaN, -0.00118628004565835, -0.0067349644377827644, 0.006951151881366968]
       Qz: [NaN, NaN, 0.003923092968761921, 0.00012125656940042973, -0.004181644879281521]
       Uz: [NaN, NaN, 3.524100247886963e-05, -0.008856683038175106, -0.007101964205503464]

CURSOR_SPATIAL_REFERENCE
~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/CURSOR_SPATIAL_REFERENCE.test.ts>`__.

This test verifies cursor and line/polyline spatial profiles on the synthetic 517 × 19 gradient image (``src/test/fixtures/spatial-raster.fits``) against NumPy references in ``src/test/fixtures/spatial-raster.json``.

1. Frontend opens ``spatial-raster.fits`` via ``openFixtureImage`` (checking shape ``517 × 19``) and reconnects cleanly for each case.
2. For nine cursor cases (mips ``1, 2, 4``; full profiles from ``start = 0``, plus partial slices ``x: 3..514``, ``y: 3..16`` at mip 2 and ``x: 5..300``, ``y: 2..15`` at mip 1), Frontend sends **SET_CURSOR** and **SET_SPATIAL_REQUIREMENTS** and compares the returned ``x``/``y`` profiles (including ``2*mip`` min/max decimation and all-NaN blocks) byte-for-byte with NaN matching.
3. For line and polyline cuts (horizontal widths 1/3/5, oblique widths 1/3/5, vertical widths 1/3, polyline widths 1/3), Frontend creates the region via **SET_REGION** and requests **SET_SPATIAL_REQUIREMENTS** (`coordinate = "x"`).

:red-text:`Check 1:` all cursor profiles match ``spatial-raster.json`` exactly, and all line/polyline cuts return matching ``start``, ``end``, ``lineAxis``, and sample count; the 4 unaffected cuts match their samples exactly, and exact sample comparisons on the 6 cuts affected by ``CARTAvis/carta-backend#1750`` are isolated into ``test.skip``.
