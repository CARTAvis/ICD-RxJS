Save Image
----------

.. uml::

    skinparam style strictuml
    hide footbox
    title Save Image workflow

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
    deactivate Backend
    User <-- Frontend: Displays image
    deactivate Frontend

    User -> Frontend: Save image
    activate Frontend
    Frontend -> Backend : 3. SAVE_FILE
    activate Backend
    Frontend <--[#red] Backend : <font color="red">4. SAVE_FILE_ACK [Check 1]</font>
    deactivate Backend
    deactivate Frontend

    User -> Frontend: Open saved image
    activate Frontend
    Frontend -> Backend : 5. OPEN_FILE (saved image)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">6. OPEN_FILE_ACK [Check 2]</font>
    deactivate Backend
    Frontend -> Backend : 7. SET_STATS_REQUIREMENTS, SET_IMAGE_CHANNELS
    activate Backend
    Frontend <--[#red] Backend : <font color="red">8. REGION_STATS_DATA [Check 3]</font>
    deactivate Backend
    User <-- Frontend: Displays saved image
    deactivate Frontend

How the tests check a saved image
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Each save goes through the same steps, in ``SaveImageHelpers.ts``:

1. Frontend sends: **SAVE_FILE** to ``<base path>/set_QA/tmp``, with ``overwrite = true`` and, unless the
   test changes it, ``rest_freq = NaN``, as the frontend sends when the user keeps the image's rest
   frequency. The backend changes the rest frequency for any other value, 0 included. Each image is
   saved under its name in the test with ``_<run>`` before the extension, e.g.
   ``M17_SWex_Original_<run>.fits``. ``<run>`` is unique to each run, so an image left by an earlier run
   is never read back

:red-text:`Check 1:` SAVE_FILE_ACK arrives within 3000 ms, with success = True, the file_id of the image
saved, and no message

2. Frontend sends: **OPEN_FILE** for the saved image, from the directory it was saved to

:red-text:`Check 2:` OPEN_FILE_ACK.success = True with the saved file's name and file_info.type the type
it was saved as, FITS or CASA, and:

   - the "Shape" computed entry and NAXIS give the expected shape

   - the header and computed entries the test lists have the expected values: reference pixels,
     RESTFRQ and SPECSYS, or the Stokes coverage

3. Frontend sends: **SET_STATS_REQUIREMENTS** for the whole image (``region_id = -1``, coordinate
   ``z``, NumPixels, Sum, Min and Max), then **SET_IMAGE_CHANNELS** for each other plane checked

:red-text:`Check 3:` for each plane checked, REGION_STATS_DATA has region_id = -1, the plane's channel
and stokes, and the number of finite pixels, their sum, minimum and maximum of the plane of the source
image it was cut from: the sum within a relative 1e-9, the rest exactly. The expected values were
computed from the source FITS files.

4. Frontend sends: **CLOSE_FILE** for the saved image, so the next save may overwrite it

SAVE_IMAGE_ORIGINAL
~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_ORIGINAL.test.ts>`__.

This test verifies the save of a whole image, unchanged, and with a new rest frequency.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.fits``, a
   640 x 800 x 25 x 1 cube, as file 0

2. Frontend sends: **SAVE_FILE** of file 0, each saved image opened as file 1:

   .. code-block:: text

     M17_SWex_Original.fits            FITS, keep_degenerate = true
     M17_SWex_Original.image           CASA, keep_degenerate = true
     M17_SWex_Original_RestFreq.fits   FITS, keep_degenerate = true, rest_freq = 86e9

:red-text:`Check:` each saved image has shape [640, 800, 25, 1], CRPIX1 = 321, CRPIX2 = 401,
CRPIX3 = 1, SPECSYS = LSRK, and RESTFRQ = 8.675429000000E+10, or 8.600000000000E+10 for the third.
Channels 0 and 24 (channel 0 for the third) have these statistics:

   .. code-block:: text

     channel 0:  216248 pixels, sum -7.625355903486325, min -0.03958672657608986, max 0.04523611068725586
     channel 24: 216171 pixels, sum 2.3909954551549237, min -0.03389069437980652, max 0.03377661108970642

SAVE_IMAGE_CHANNEL
~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_CHANNEL.test.ts>`__.

This test verifies the save of a range of channels. ``channels = [5, 20, 1]`` keeps channels 5 to 20,
both included, so the saved cube has 16 channels and its channel 0 is channel 5 of the source.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.fits`` as
   file 0

2. Frontend sends: **SAVE_FILE** of file 0 with ``channels = [5, 20, 1]`` and
   ``keep_degenerate = true``, as ``M17_SWex_Partial.image`` (CASA) and ``M17_SWex_Partial.fits``
   (FITS), each opened as file 1

:red-text:`Check:` each saved image has shape [640, 800, 16, 1], CRPIX3 = -4 and CRVAL3 =
8.675139618840E+10, so each channel keeps its frequency, and the rest frequency and spectral frame of
the source. Its channels 0 and 15 have the statistics of channels 5 and 20 of the source:

   .. code-block:: text

     channel 0:  216171 pixels, sum -6.045401262677018, min -0.037339769303798676, max 0.03981146216392517
     channel 15: 216171 pixels, sum -6.857599157962202, min -0.03299679979681969, max 0.03232492879033089

SAVE_IMAGE_STOKES
~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_STOKES.test.ts>`__.

This test verifies the save of a range of channels and Stokes. ``HH211_IQU.fits`` is a 1049 x 1049
cube of 5 channels in Stokes I, Q and U. ``stokes = [1, 2, 1]`` is what the frontend sends for the
Stokes option "BC".

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/HH211_IQU.fits`` as
   file 0

2. Frontend sends: **SAVE_FILE** of file 0 with ``channels = [0, 2, 1]``, ``stokes = [1, 2, 1]`` and
   ``keep_degenerate = true``, as ``HH211_QU_test.image`` (CASA) and ``HH211_QU_test.fits`` (FITS),
   each opened as file 1

:red-text:`Check:` each saved image has shape [1049, 1049, 3, 2], Stokes coverage [Q, U],
RESTFRQ = 3.465910000000E+11 and SPECSYS = LSRK. Its Stokes 0 is Q and Stokes 1 is U:

   .. code-block:: text

     channel 0, stokes 0 (Q): 736449 pixels, sum -1.9796675131322985, min -0.1289738267660141, max 0.13780106604099274
     channel 2, stokes 1 (U): 736617 pixels, sum -2.785858446918472, min -0.017408672720193863, max 0.016369016841053963

SAVE_IMAGE_CHOP
~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_CHOP.test.ts>`__.

This test verifies the save of the part of an image inside a region, as the frontend does when a
region is chosen in the save dialog.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.fits`` as
   file 0

2. Frontend sends: **SET_REGION** on file 0 for a rectangle centred on (200, 600) with size 350 x 350,
   then a polygon with corners (25, 775), (375, 775), (375, 425), (25, 425)

:red-text:`Check 1:` both SET_REGION_ACKs succeed, with ids 1 and 2

3. Frontend sends: **SAVE_FILE** of file 0 with ``region_id`` 1, then 2, each as FITS and as CASA,
   to ``M17_SWex_Chop_Rectangle.fits``, ``M17_SWex_Chop_Rectangle.image``,
   ``M17_SWex_Chop_Polygon.fits`` and ``M17_SWex_Chop_Polygon.image``, each opened as file 1

:red-text:`Check 2:` both regions cover pixels 25 to 375 in x and 425 to 775 in y. Each saved image has
shape [351, 351, 25, 1], CRPIX1 = 296 and CRPIX2 = -24 (321 - 25 and 401 - 425, so each pixel keeps
its world coordinates), CRPIX3 = 1, and the rest frequency and spectral frame of the source. Its
channels 0 and 24 have the statistics of that box of the source:

   .. code-block:: text

     channel 0:  61833 pixels, sum -0.05308750101945492, min -0.028237944468855858, max 0.03493321314454079
     channel 24: 61811 pixels, sum 2.281100309002184, min -0.03328254818916321, max 0.02802731841802597

SAVE_IMAGE_CHOP_SHARED
~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_CHOP_SHARED.test.ts>`__.

This test verifies the save of the part of an image inside a region drawn on another image: the
backend has to carry the region over.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``), then **OPEN_FILE** for ``set_QA/M17_SWex.fits`` as
   file 0 and ``set_QA/M17_SWex.image``, the same cube in CASA format, as file 1

2. Frontend sends: **SET_REGION** on file 0 for the rectangle and polygon of SAVE_IMAGE_CHOP

:red-text:`Check 1:` both SET_REGION_ACKs succeed, with ids 1 and 2

3. Frontend sends: **SAVE_FILE** of file 1 with ``region_id`` 1, then 2, each as FITS and as CASA, to
   ``M17_SWex_Chop_Shared_Rectangle.fits`` and so on, each opened as file 2

:red-text:`Check 2:` each saved image is the one of SAVE_IMAGE_CHOP: the same shape, reference pixels,
rest frequency, spectral frame, and statistics of channels 0 and 24

SAVE_IMAGE_DROP_DEG
~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_DROP_DEG.test.ts>`__.

This test verifies the save of a whole image without its degenerate axes. ``M17_SWex.fits`` has one
Stokes, so ``keep_degenerate = false`` drops the Stokes axis.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.fits`` as
   file 0

2. Frontend sends: **SAVE_FILE** of file 0 with ``keep_degenerate = false``, as
   ``M17_SWex_Drop_Deg.fits`` (FITS) and ``M17_SWex_Drop_Deg.image`` (CASA), each opened as file 1

:red-text:`Check:` each saved image has shape [640, 800, 25], NAXIS = 3, the Shape entry
"[640, 800, 25] (RA, DEC, FREQ)", the rest frequency and spectral frame of the source, and channels 0
and 24 with the statistics given for SAVE_IMAGE_ORIGINAL

SAVE_IMAGE_ERROR_MESSAGE
~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_ERROR_MESSAGE.test.ts>`__.

This test verifies saves which have to fail with a message which says why.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.fits`` as
   file 0

2. Frontend sends: **SET_REGION** on file 0 for a rectangle centred on (-100, 35) with size 50 x 50,
   entirely left of the image

:red-text:`Check 1:` SET_REGION_ACK succeeds with id 1

3. Frontend sends: **SAVE_FILE** of region 1, as ``M17_SWex_error_<run>.fits`` (FITS) and
   ``M17_SWex_error_<run>.image`` (CASA)

:red-text:`Check 2:` each SAVE_FILE_ACK has success = False, file_id = 0 and message = "The selected region
is entirely outside the image."

4. Frontend sends: **SAVE_FILE** of file 0 as ``M17_SWex_Source_<run>.fits`` with ``overwrite = false``,
   then **OPEN_FILE** of that copy as file 2, then **SAVE_FILE** of file 2 over its own file, with
   ``rest_freq = 86e9`` and ``overwrite = true``, then **CLOSE_FILE** and **OPEN_FILE** of the copy
   again. The source is a copy the test saved, not the shared ``M17_SWex.fits``: if the guard failed,
   the save would replace the file it was tried on

:red-text:`Check 3:` the copy is saved and opens with RESTFRQ = 8.675429000000E+10. The save over it has
success = False and message = "Cannot overwrite the source image.", and the copy still has
RESTFRQ = 8.675429000000E+10

5. Frontend sends: **SAVE_FILE** of file 0 to ``M17_SWex_Overwrite_<run>.fits`` with
   ``overwrite = false``, a new file, then **OPEN_FILE** of it as file 1 and **CLOSE_FILE**

:red-text:`Check 4:` SAVE_FILE_ACK has success = True and no message, and the saved image has the
source's RESTFRQ = 8.675429000000E+10

6. Frontend sends: **SAVE_FILE** to the same file with ``rest_freq = 86e9`` and ``overwrite = false``,
   then **OPEN_FILE** of it as file 1 and **CLOSE_FILE**

:red-text:`Check 5:` SAVE_FILE_ACK has success = False, message = "Cannot overwrite existing image." and
overwrite_confirmation_required = True, and the image still has RESTFRQ = 8.675429000000E+10

7. Frontend sends: **SAVE_FILE** again with ``overwrite = true``, as the frontend does once the user
   confirms the overwrite, then **OPEN_FILE** of it as file 1 and **CLOSE_FILE**

:red-text:`Check 6:` SAVE_FILE_ACK has success = True and no message, and the image now has
RESTFRQ = 8.600000000000E+10

SAVE_IMAGE_FITS_REFERENCE
~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/SAVE_IMAGE_FITS_REFERENCE.test.ts>`__.

This test verifies a cropped FITS save against an independent NumPy/Astropy fixture (``src/test/fixtures/saved-crop.json``).

1. Frontend sends: **OPEN_FILE** for ``set_QA/M17_SWex.fits`` as file 0

2. Frontend sends: **SET_REGION** for an 11 x 11 rectangle at (210, 145) crossing the NaN boundary, then **SAVE_FILE** with ``channels = [2, 6, 1]`` and ``rest_freq = 86e9`` as FITS, and opens the saved image as file 1

:red-text:`Check 1:` uncompressed ``RASTER_TILE_DATA`` for every selected channel (read in reverse channel order) preserves the axis order, shape, every pixel, and the NaN mask exactly.

:red-text:`Check 2:` the saved FITS headers keep ``CUNIT3 = Hz`` and uncoupled spectral axes, store negative ``CDELT3``, match the Astropy descending frequencies within 0.2 Hz, and report the expected radio velocity range at 86 GHz.

:red-text:`Check 3:` **SET_REGION** (point) and **EXPORT_REGION** (DS9 world ICRS) at the four corners and center match the Astropy sky coordinates from the source cube.
