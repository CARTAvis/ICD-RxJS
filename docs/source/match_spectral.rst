Match Spectral
--------------

.. uml::

    skinparam style strictuml
    hide footbox
    title Match Spectral workflow

    actor User

    box "Client-side" #EDEDED
            participant Frontend
    end box

    box "Server-side" #lightblue
        participant Backend
    end box

    User -> Frontend: Open four images
    activate Frontend
    Frontend -> Backend : 1. OPEN_FILE (x4)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">2. OPEN_FILE_ACK (x4) [Check 1]</font>
    deactivate Backend
    deactivate Frontend

    User -> Frontend: Set a rectangle on three images
    activate Frontend
    Frontend -> Backend : 3. SET_REGION (x3)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">4. SET_REGION_ACK (x3) [Check 2]</font>
    deactivate Backend

    Frontend -> Backend : 5. SET_SPECTRAL_REQUIREMENTS (x6)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">6. SPECTRAL_PROFILE_DATA (x6) [Check 3]</font>
    deactivate Backend

    User -> Frontend: Rotate the rectangles
    Frontend -> Backend : 7. SET_REGION (x3)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">8. SPECTRAL_PROFILE_DATA (x6) [Check 4]</font>
    deactivate Backend
    User <-- Frontend: Displays matched profiles
    deactivate Frontend

MATCH_SPECTRAL
~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/MATCH_SPECTRAL.test.ts>`__.

This test verifies the spectral profiles of a region on images matched in space and in spectral axis.

The frontend keeps the regions of matched images on the reference image: SET_REGION names the
reference file, and a widget of a matched image asks for that region's profiles or statistics with the
matched image's file id. The backend applies the region to the matched image through the world
coordinates of both. The cursor is not matched by the backend: the frontend converts it and sends
SET_CURSOR in the pixels of the image under it.

The four images share their spatial coordinates, and have their own spectral axes. The test runs twice,
with the copy of the CO cube as CASA and as HDF5.

1. Frontend sends: **OPEN_FILE** of four images

   .. code-block:: text

     file_id = 100: HD163296_CO_2_1.fits    (250 channels)
     file_id = 101: HD163296_13CO_2-1.fits  (110 channels)
     file_id = 102: HD163296_C18O_2-1.fits  (150 channels)
     file_id = 103: HD163296_CO_2_1.image or HD163296_CO_2_1.hdf5 (250 channels)

:red-text:`Check 1:` each OPEN_FILE_ACK succeeds with its file id and name, and the image has its shape; spectral headers on file 103 (``CTYPE3``, ``CUNIT3``, ``SPECSYS``, ``CRVAL3``, ``CDELT3``, ``CRPIX3``, ``RESTFRQ``) match file 100.

2. Frontend sends: **SET_REGION** of a new region (region_id = -1) on files 100, 101 and 102: the same
   rectangle on each

   .. code-block:: text

     region_type = RECTANGLE
     control_points = [{x: 200, y: 200}, {x: 200, y: 200}]
     rotation = 0

:red-text:`Check 2:` the SET_REGION_ACKs succeed with region ids 1, 2 and 3. Region 1, on the CO cube,
is the one the frontend matches; regions 2 and 3 are the same rectangle drawn on the 13CO and C18O
cubes themselves, to compare with

3. Frontend sends: **SET_SPECTRAL_REQUIREMENTS** of region 1 on files 100 to 103, region 2 on file 101
   and region 3 on file 102

   .. code-block:: text

     spectral_profiles = [{coordinate: "z", stats_types: [Mean, Sum, NumPixels]}]

:red-text:`Check 3:` each SPECTRAL_PROFILE_DATA is of its file and region, complete (progress = 1), of
Stokes 0, with a mean, sum, and pixel count for each channel of its image:

   - the pixel count is 40401 (201 x 201, the edges being on pixel centres) in every channel
   - the means are finite
   - every channel sum matches the Astropy FITS projection in ``src/test/fixtures/matching.json`` within ``max(1e-7, 1e-10 * |expected|)``, and is NaN where the projection is ``null`` (a channel of only NaN pixels)
   - region 1 on file 103 has the means of region 1 on file 100, to 1 part in 10\ :sup:`12`
   - region 1 on files 101 and 102 has the means of regions 2 and 3 on them, to 1 part in 10\ :sup:`12`

4. Frontend sends: **SET_REGION** of regions 1, 2 and 3, rotated by 30°, with the requirements kept

:red-text:`Check 4:` the six SPECTRAL_PROFILE_DATA arrive again, as in Check 3, over 40001 pixels in every
channel
