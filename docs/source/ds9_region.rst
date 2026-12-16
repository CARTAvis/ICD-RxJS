DS9 Region
----------

.. uml::

    skinparam style strictuml
    hide footbox
    title DS9 region import/export workflow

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

    User -> Frontend: Browse region files
    activate Frontend
    Frontend -> Backend : 3. REGION_LIST_REQUEST
    activate Backend
    Frontend <--[#red] Backend : <font color="red">4. REGION_LIST_RESPONSE [Check 1]</font>
    deactivate Backend
    User <-- Frontend: Displays region list
    deactivate Frontend

    User -> Frontend: Get region file info
    activate Frontend
    Frontend -> Backend : 5. REGION_FILE_INFO_REQUEST
    activate Backend
    Frontend <--[#red] Backend : <font color="red">6. REGION_FILE_INFO_RESPONSE [Check 2]</font>
    deactivate Backend
    User <-- Frontend: Displays region file info
    deactivate Frontend

    User -> Frontend: Import region file
    activate Frontend
    Frontend -> Backend : 7. IMPORT_REGION
    activate Backend
    Frontend <--[#red] Backend : <font color="red">8. IMPORT_REGION_ACK [Check 3]</font>
    deactivate Backend
    User <-- Frontend: Displays imported regions
    deactivate Frontend

    User -> Frontend: Export regions
    activate Frontend
    Frontend -> Backend : 9. EXPORT_REGION
    activate Backend
    Frontend <--[#red] Backend : <font color="red">10. EXPORT_REGION_ACK [Check 4]</font>
    deactivate Backend
    User <-- Frontend: Region file saved
    deactivate Frontend

DS9_REGION_INFO
~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_INFO.test.ts>`__.

This test verifies the region file browser: the list of region files in a folder, and the info and
lines of a file, which the frontend shows before the file is imported. The folder is given relative to
the top-level folder, as the frontend sends the directory a list response returned.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.image``

:red-text:`Check 1:` OPEN_FILE_ACK.success = True and OPEN_FILE_ACK.file_info.name = "M17_SWex.image",
and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **REGION_LIST_REQUEST**

   .. code-block:: protobuf

     directory = "set_QA/regionTest"
     filter_mode = Content

:red-text:`Check 2:` the REGION_LIST_RESPONSE should satisfy:

   - Should arrive within 1200 ms

   - success = True, directory = "set_QA/regionTest", parent = "set_QA", and no subdirectories

   - every file listed is of type DS9_REG or CRTF

   - "M17_SWex_regionSet1_world_v4.reg" is listed once, as DS9_REG of 1536 bytes, and
     "M17_SWex_regionSet1_pix_v4.reg" once, as DS9_REG of 1201 bytes

3. Frontend sends: **REGION_FILE_INFO_REQUEST** for each of the two files

   .. code-block:: protobuf

     directory = "set_QA/regionTest"
     file = "M17_SWex_regionSet1_world_v4.reg"  (then "M17_SWex_regionSet1_pix_v4.reg")

:red-text:`Check 3:` for each file, the REGION_FILE_INFO_RESPONSE should satisfy:

   - Should arrive within 6000 ms

   - success = True, no message, and file_info with the file's name, type = DS9_REG and its size

   - contents = every line of the file: the header, the global properties, the coordinate system
     (``icrs`` or ``image``), the 16 regions, and an empty last line, as the file ends with a newline

4. Frontend sends: **SET_REGION** for a point at (320, 400), and **EXPORT_REGION** of it in pixel
   coordinates to ``<base path>/set_QA/tmp/DS9_REGION_INFO_content_<run>.txt``, a DS9 file whose
   extension names no region format. ``<run>`` is unique to each run, so the file is always new

:red-text:`Check 4:` SET_REGION_ACK and EXPORT_REGION_ACK have success = True

5. Frontend sends: **REGION_LIST_REQUEST** for ``<base path>/set_QA/tmp``, once with
   ``filter_mode = Content`` and once with ``filter_mode = Extension``

:red-text:`Check 5:` in Content mode, which reads each file's first line, the file is listed once,
as DS9_REG; in Extension mode it is not listed

DS9_REGION_IMPORT_INTERNAL
~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_IMPORT_INTERNAL.test.ts>`__.

This test verifies the import of DS9 region files written by CARTA: the same 16 regions of
``M17_SWex.image``, saved once in world (``icrs``) and once in pixel (``image``) coordinates.

The expected regions follow from what the backend's DS9 importer does with each line:

   - Pixel coordinates in a DS9 file start at 1 and CARTA's at 0, so a centre or vertex in the pixel
     file is one less in IMPORT_REGION_ACK. Sizes and radii are kept as they are.

   - A box keeps its angle as its rotation. A circle becomes an ellipse with both radii equal and
     rotation 0. An ellipse with unequal radii has its DS9 angle less 90 as its rotation, so 90
     becomes 0 and 135 becomes 45.

   - World coordinates and arcsecond lengths are converted with the image's coordinate system, at
     0.4" per pixel.

   - The style comes from the line's properties, ``color=#2EE6D6 width=2``, with no dash list, as the
     global properties have ``dash=0``.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.image``

:red-text:`Check 1:` OPEN_FILE_ACK.success = True and OPEN_FILE_ACK.file_info.name = "M17_SWex.image",
and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **IMPORT_REGION** for the world coordinate file

   .. code-block:: protobuf

     directory = "<base path>/set_QA/regionTest"
     file = "M17_SWex_regionSet1_world_v4.reg"
     type = DS9_REG
     group_id = 0

:red-text:`Check 2:` the IMPORT_REGION_ACK should satisfy:

   - Should arrive within 500 ms

   - success = True and no message

   - regions and region_styles both hold regions 1 to 16, and nothing else

   - each region has the type, rotation and control points below, within 0.0005 pixel, and the style
     color = "#2EE6D6", line_width = 2, no dash list and no name:

     .. code-block:: protobuf

       1:  POINT     (-103.8, 613.1)
       2:  RECTANGLE (-106.4, 528.9), size (75.1, 75.1),   rotation 0
       3:  RECTANGLE (-118.0, 412.4), size (137.2, 54.4),  rotation 0
       4:  RECTANGLE (-120.6, 251.9), size (173.5, 44.0),  rotation 45
       5:  ELLIPSE   (758.3, 635.1),  radii (50.5, 50.5),  rotation 0   (a circle)
       6:  ELLIPSE   (749.3, 486.2),  radii (29.8, 69.9),  rotation 0   (DS9 angle 90)
       7:  ELLIPSE   (745.4, 369.7),  radii (18.1, 79.0),  rotation 45  (DS9 angle 135)
       8:  POLYGON   (757.0, 270.1), (715.6, 118.6), (829.5, 191.1)
       9:  POINT     (175.8, 591.1)
       10: RECTANGLE (168.0, 519.9),  size (57.0, 57.0),   rotation 0
       11: RECTANGLE (130.5, 429.3),  size (121.7, 36.208), rotation 0
       12: RECTANGLE (100.7, 284.3),  size (137.2, 36.2),  rotation 45
       13: ELLIPSE   (496.8, 574.3),  radii (49.2, 49.2),  rotation 0   (a circle)
       14: ELLIPSE   (533.1, 435.7),  radii (25.9, 69.9),  rotation 0   (DS9 angle 90)
       15: ELLIPSE   (522.7, 307.6),  radii (22.0, 80.3),  rotation 45  (DS9 angle 135)
       16: POLYGON   (491.6, 228.6), (416.5, 110.8), (586.1, 106.9)

3. Frontend sends: **IMPORT_REGION** for the pixel coordinate file,
   ``M17_SWex_regionSet1_pix_v4.reg``, with the same directory, type and group_id

:red-text:`Check 3:` the IMPORT_REGION_ACK should satisfy:

   - success = True and no message

   - regions and region_styles both hold regions 17 to 32: the ids go on from the regions already
     imported

   - each region is the same as in Check 2, in the same order, with the same style, except that the
     height of region 27 is 36.21, as the pixel file rounds it. The control points and rotation are
     the file's values as float32 exactly

DS9_REGION_IMPORT_EXCEPTION
~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_IMPORT_EXCEPTION.test.ts>`__.

This test verifies that imports which cannot succeed fail with a message which says why, and set no
region. ``M17_SWex_regionSet2_pix.reg`` and ``M17_SWex_regionSet2_world.reg`` each hold two ``symbol``
lines, a shape DS9 does not have, and no other region.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.image``

:red-text:`Check 1:` OPEN_FILE_ACK.success = True and OPEN_FILE_ACK.file_info.name = "M17_SWex.image",
and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **IMPORT_REGION** with ``type = DS9_REG`` and ``group_id = 0``, for each of these
   files in ``<base path>/set_QA/regionTest``

:red-text:`Check 2:` each IMPORT_REGION_ACK arrives within 500 ms with success = False and this message:

   .. code-block:: text

     M17_SWex_regionSet2_pix.reg:          "Invalid DS9 region syntax: symbol\nInvalid DS9 region syntax: symbol\n"
     M17_SWex_regionSet2_world.reg:        "Invalid DS9 region syntax: symbol\nInvalid DS9 region syntax: symbol\n"
     M17_SWex_regionSet_nonexistent.reg:   "Import region failed: File M17_SWex_regionSet_nonexistent.reg does not exist."
     "" (no file name):                    "Import region failed: cannot import by filename or contents."

3. Frontend sends: **IMPORT_REGION** for ``M17_SWex_regionSet1_pix_v4.reg``, a valid file

:red-text:`Check 3:` IMPORT_REGION_ACK.success = True with no message, and regions and region_styles hold
regions 1 to 16: the failed imports set no region

DS9_REGION_IMPORT_OUT_OF_RANGE
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_IMPORT_OUT_OF_RANGE.test.ts>`__.

This test verifies that a DS9 region with a number out of the range of a double, or a text angle which
is not a number, is rejected with a message, and that the backend keeps running
(`carta-backend#1722 <https://github.com/CARTAvis/carta-backend/issues/1722>`__). The regions are sent
as the contents of the file, not as a file name.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.image``

:red-text:`Check 1:` OPEN_FILE_ACK.success = True, and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **IMPORT_REGION** with ``type = DS9_REG``, ``group_id = 0`` and each of these contents

:red-text:`Check 2:` each IMPORT_REGION_ACK arrives within 500 ms with success = False and this message:

   .. code-block:: text

     "image\ncircle(10,10,1e999)\n":                    "ellipse invalid parameter 1e999, out of range.\nInvalid DS9 region syntax: circle\n"
     "image\nellipse(20,20,1e-999,3)\n":                "ellipse invalid parameter 1e-999, out of range.\nInvalid DS9 region syntax: ellipse\n"
     "image\n# text(10,10) textangle=abc text={a}\n":   "text invalid parameter textangle=abc.\nInvalid DS9 region syntax: text\n"

3. Frontend sends: **IMPORT_REGION** with the contents ``"image\ncircle(10,10,1e999)\ncircle(20,20,5)\n"``

:red-text:`Check 3:` IMPORT_REGION_ACK.success = True with the message of the first circle, and regions
holds one ELLIPSE region with radii (5, 5)

DS9_REGION_IMPORT_EXPORT
~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_IMPORT_EXPORT.test.ts>`__.

This test verifies a round trip of a DS9 region file through CARTA. ``M17_SWex_testRegions_pix.reg``
holds one region of each kind CARTA can import. It is imported, the regions are exported in world and
in pixel coordinates with the styles they were imported with, as the frontend does, and both exports
are imported again.

CARTA writes a text annotation as a ``# textbox`` line and a ``# text`` line, which import as one
ANNTEXT region, so the file's 11 region lines are 10 regions.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.image``

:red-text:`Check 1:` OPEN_FILE_ACK.success = True and OPEN_FILE_ACK.file_info.name = "M17_SWex.image",
and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **IMPORT_REGION**

   .. code-block:: protobuf

     directory = "<base path>/set_QA/regionTest"
     file = "M17_SWex_testRegions_pix.reg"
     type = DS9_REG
     group_id = 0

:red-text:`Check 2:` the IMPORT_REGION_ACK should satisfy:

   - Should arrive within 500 ms, with success = True and no message

   - regions and region_styles hold regions 1 to 10, with these control points (within 0.0001 pixel)
     and rotations:

     .. code-block:: text

       1:  RECTANGLE (320, 400), size (40, 100)
       2:  RECTANGLE (320, 400), size (100, 40)
       3:  RECTANGLE (320, 400), size (200, 40), rotation 45
       4:  POLYGON   (320, 400), (320, 600), (400, 400)
       5:  ELLIPSE   (320, 400), radii (200, 200)         (a circle)
       6:  ELLIPSE   (320, 400), radii (100, 20), rotation 45   (DS9 angle 135)
       7:  LINE      (320, 400), (320, 300)
       8:  ANNVECTOR (320, 400), (369.9995, 449.9995)     (length 70.71 at 45 degrees)
       9:  ANNTEXT   (320, 400), (0, 0)                   (size 0 lets the frontend size the text)
       10: POINT     (320, 300)

   - every style has color = "green", line_width = 1, no dash list and no name. The vector's
     annotation style has font "Helvetica", size 10, style "normal"; the text's has text_label0 =
     "CARTA REGION TEST", font "Helvetica", size 20, style "normal"

3. Frontend sends: **EXPORT_REGION** to ``<base path>/set_QA/tmp``, with the styles of Check 2, once in
   world coordinates to ``M17_SWex_testRegions_pix_export_to_world_<run>.reg`` and once in pixel
   coordinates to ``M17_SWex_testRegions_pix_export_to_pix_<run>.reg``. ``<run>`` is unique to each
   run, so a file left by an earlier run is never read back

:red-text:`Check 3:` for each export:

   - EXPORT_REGION_ACK arrives within 500 ms, with success = True, no message and no contents

   - REGION_FILE_INFO_RESPONSE for the file, in the directory it was exported to, has success = True,
     type = DS9_REG, and a header line ``# Region file format: DS9 CARTA <version>``

   - the pixel file's other lines are those of ``M17_SWex_testRegions_pix.reg``, exactly

   - the world file's other lines are the same regions, in the same order, with the same properties
     after them, and ``icrs`` for ``image``

4. Frontend sends: **IMPORT_REGION** for each exported file

:red-text:`Check 4:` each IMPORT_REGION_ACK has success = True and no message, holds regions 11 to 20
(world) and 21 to 30 (pixel), and they are the regions and styles of Check 2: within 0.001 pixel for
the world file, which passes through the coordinate conversion, and 0.0001 pixel for the pixel file

DS9_REGION_EXPORT
~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_EXPORT.test.ts>`__.

This test verifies the export of regions drawn in CARTA to DS9 region files. 16 regions are set with
SET_REGION, as the frontend does when they are drawn, exported in world and in pixel coordinates, and
imported again.

What the backend's DS9 exporter writes for each region:

   - Centres and vertices are one more in a pixel file, as DS9 counts pixels from 1, and every value
     has 2 decimals. In a world file, centres and vertices are in degrees and sizes in arcseconds.

   - A box keeps its rotation as its angle. An ellipse with equal radii is a circle; otherwise its
     angle is its rotation plus 90.

   - The style becomes the line's properties, ``# color=#2EE6D6 width=2``.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.image``

:red-text:`Check 1:` OPEN_FILE_ACK.success = True and OPEN_FILE_ACK.file_info.name = "M17_SWex.image",
and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **SET_REGION** with ``file_id = 0`` and ``region_id = -1`` for each of 16 regions:
   2 points, 6 rectangles, 6 ellipses (2 of them circles) and 2 polygons, with rotations 0 and 45

:red-text:`Check 2:` each SET_REGION_ACK has success = True, and the regions get ids 1 to 16

3. Frontend sends: **EXPORT_REGION** of regions 1 to 16, each with style color = "#2EE6D6",
   line_width = 2, to ``<base path>/set_QA/tmp``: in world coordinates to
   ``M17_SWex_handMadeRegions_world_<run>.reg``, then in pixel coordinates to
   ``M17_SWex_handMadeRegions_pix_<run>.reg``. ``<run>`` is unique to each run, so a file left by an
   earlier run is never read back

:red-text:`Check 3:` for each export:

   - EXPORT_REGION_ACK arrives within 500 ms, with success = True, no message and no contents

   - REGION_FILE_INFO_RESPONSE for the file, in the directory it was exported to, has success = True,
     type = DS9_REG, a header line ``# Region file format: DS9 CARTA <version>``, CARTA's global properties line, and the coordinate
     system, ``icrs`` or ``image``

   - the pixel file's region lines are, exactly:

     .. code-block:: text

       point(-108.58, 619.56) # color=#2EE6D6 width=2
       box(-113.75, 509.71, 90.47, 90.47, 0) # color=#2EE6D6 width=2
       box(-113.75, 333.94, 170.60, 64.62, 0) # color=#2EE6D6 width=2
       box(-125.38, 168.51, 149.92, 38.77, 45) # color=#2EE6D6 width=2
       circle(759.92, 635.07, 62.03) # color=#2EE6D6 width=2
       ellipse(752.16, 445.09, 29.73, 93.05, 90) # color=#2EE6D6 width=2
       ellipse(750.87, 291.29, 25.85, 84.01, 135) # color=#2EE6D6 width=2
       polygon(758.63, 185.31, 699.17, 67.71, 832.29, 107.77) # color=#2EE6D6 width=2
       point(200.31, 566.57) # color=#2EE6D6 width=2
       box(193.84, 474.81, 67.21, 67.21, 0) # color=#2EE6D6 width=2
       box(175.75, 361.08, 118.90, 46.53, 0) # color=#2EE6D6 width=2
       box(205.48, 255.10, 121.49, 46.53, 45) # color=#2EE6D6 width=2
       circle(416.14, 554.94, 45.23) # color=#2EE6D6 width=2
       ellipse(407.09, 424.41, 20.68, 68.50, 90) # color=#2EE6D6 width=2
       ellipse(400.63, 332.65, 19.39, 71.08, 135) # color=#2EE6D6 width=2
       polygon(417.43, 230.55, 336.01, 93.55, 514.36, 136.20) # color=#2EE6D6 width=2

   - the world file's region lines are the same regions, in the same order, with the same properties

4. Frontend sends: **EXPORT_REGION** to the same file again, with ``overwrite = false``, as the
   frontend does before it asks whether to overwrite. It sends region 1 only, with color = "#FF0000",
   line_width = 5 and dash list [4, 2], so a file written anyway would read differently

:red-text:`Check 4:` the export fails: success = False, message = "Export region failed: cannot
overwrite existing file.", and overwrite_confirmation_required = True; and REGION_FILE_INFO_RESPONSE
for the file returns the same lines as in Check 3

5. Frontend sends: **IMPORT_REGION** for the exported file

:red-text:`Check 5:` IMPORT_REGION_ACK has success = True and no message, and holds regions 17 to 32
(world file) or 33 to 48 (pixel file), which are the 16 regions set, in order, with the style they
were exported with: within 0.001 pixel from the world file, and within 0.005 pixel from the pixel
file, whose values are rounded to 2 decimals
