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

   - every file listed is a ``.reg`` file of type DS9_REG or a ``.crtf`` file of type CRTF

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

This test verifies that importing invalid DS9 region files produces appropriate error messages.

1. Frontend sends: **CLOSE_FILE** (``CloseFile``) and **OPEN_FILE** (``OpenFile``)

   .. code-block:: protobuf

     directory = "set_QA"
     file = "M17_SWex.image"
     hdu = ""
     file_id = 0
     render_mode = RASTER

2. Backend returns: **OPEN_FILE_ACK** (``OpenFileAck``) and **REGION_HISTOGRAM_DATA**

:red-text:`Check 1:` the OPEN_FILE_ACK should satisfy:

   - OPEN_FILE_ACK.success = True

**Case 1: Import invalid pixel coordinate region file**

3. Frontend sends: **IMPORT_REGION** (``ImportRegion``)

   .. code-block:: protobuf

     directory = "<region_subdirectory>"
     file = "M17_SWex_regionSet2_pix.reg"
     type = DS9_REG
     group_id = 0

:red-text:`Check 2:` the IMPORT_REGION_ACK should satisfy:

   - The import should fail with error message containing: "Invalid DS9 region syntax:"

**Case 2: Import invalid world coordinate region file**

4. Frontend sends: **IMPORT_REGION** (``ImportRegion``)

   .. code-block:: protobuf

     directory = "<region_subdirectory>"
     file = "M17_SWex_regionSet2_world.reg"
     type = DS9_REG
     group_id = 0

:red-text:`Check 3:` the IMPORT_REGION_ACK should satisfy:

   - The import should fail with error message containing: "Invalid DS9 region syntax:"

DS9_REGION_IMPORT_EXPORT
~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_IMPORT_EXPORT.test.ts>`__.

This test verifies the full round-trip of importing a DS9 region file, exporting it to both world and pixel coordinates, and re-importing the exported files. It uses a region file containing 10 region types including rectangles, ellipses, polygons, lines, vectors, text annotations, and points.

1. Frontend sends: **CLOSE_FILE** (``CloseFile``) and **OPEN_FILE** (``OpenFile``)

   .. code-block:: protobuf

     directory = "set_QA"
     file = "M17_SWex.image"
     hdu = ""
     file_id = 0
     render_mode = RASTER

2. Backend returns: **OPEN_FILE_ACK** (``OpenFileAck``) and **REGION_HISTOGRAM_DATA**

:red-text:`Check 1:` the OPEN_FILE_ACK should satisfy:

   - OPEN_FILE_ACK.success = True

3. Frontend sends: **ADD_REQUIRED_TILES** and **SET_CURSOR**

   .. code-block:: protobuf

     file_id = 0
     tiles = [0]
     point = {x: 1.0, y: 1.0}

**Import initial region file:**

4. Frontend sends: **IMPORT_REGION** (``ImportRegion``)

   .. code-block:: protobuf

     directory = "<region_subdirectory>"
     file = "M17_SWex_testRegions_pix.reg"
     type = DS9_REG
     group_id = 0

5. Backend returns: **IMPORT_REGION_ACK** (``ImportRegionAck``)

:red-text:`Check 2:` the IMPORT_REGION_ACK should satisfy:

   - IMPORT_REGION_ACK.success = True
   - Length of regions = 10
   - Regions should include:

     - Region 1: RECTANGLE at (320, 400), size (40, 100)
     - Region 2: RECTANGLE at (320, 400), size (100, 40)
     - Region 3: RECTANGLE at (320, 400), size (200, 40), rotation = 45
     - Region 4: POLYGON with vertices (320, 400), (320, 600), (400, 400)
     - Region 5: ELLIPSE at (320, 400), semi-axes (200, 200)
     - Region 6: ELLIPSE at (320, 400), semi-axes (100, 20), rotation = 45
     - Region 7: LINE from (320, 400) to (320, 300)
     - Region 8: ANNVECTOR from (320, 400) to (370, 450)
     - Region 9: ANNTEXT at (320, 400) with label "CARTA REGION TEST"
     - Region 10: POINT at (320, 300)

**Export to world coordinates:**

6. Frontend sends: **EXPORT_REGION** (``ExportRegion``)

   .. code-block:: protobuf

     directory = "<save_subdirectory>"
     file = "M17_SWex_testRegions_pix_export_to_world.reg"
     type = DS9_REG
     coord_type = WORLD
     file_id = 0

7. Backend returns: **EXPORT_REGION_ACK** (``ExportRegionAck``)

:red-text:`Check 3:` the EXPORT_REGION_ACK should satisfy:

   - EXPORT_REGION_ACK.success = True
   - EXPORT_REGION_ACK.contents = [] (empty, written to file)

**Export to pixel coordinates:**

8. Frontend sends: **EXPORT_REGION** (``ExportRegion``)

   .. code-block:: protobuf

     directory = "<save_subdirectory>"
     file = "M17_SWex_testRegions_pix_export_to_pix.reg"
     type = DS9_REG
     coord_type = PIXEL
     file_id = 0

9. Backend returns: **EXPORT_REGION_ACK** (``ExportRegionAck``)

:red-text:`Check 4:` the EXPORT_REGION_ACK should satisfy:

   - EXPORT_REGION_ACK.success = True
   - EXPORT_REGION_ACK.contents = [] (empty, written to file)

**Re-import exported world coordinate file:**

10. Frontend sends: **IMPORT_REGION** (``ImportRegion``)

    .. code-block:: protobuf

      directory = "<save_subdirectory>"
      file = "M17_SWex_testRegions_pix_export_to_world.reg"
      type = DS9_REG
      group_id = 0

11. Backend returns: **IMPORT_REGION_ACK** (``ImportRegionAck``)

:red-text:`Check 5:` the re-imported world coordinate IMPORT_REGION_ACK should satisfy:

    - IMPORT_REGION_ACK.success = True
    - Length of regions = 10
    - Last region ID = 20

**Re-import exported pixel coordinate file:**

12. Frontend sends: **IMPORT_REGION** (``ImportRegion``)

    .. code-block:: protobuf

      directory = "<save_subdirectory>"
      file = "M17_SWex_testRegions_pix_export_to_pix.reg"
      type = DS9_REG
      group_id = 0

13. Backend returns: **IMPORT_REGION_ACK** (``ImportRegionAck``)

:red-text:`Check 6:` the re-imported pixel coordinate IMPORT_REGION_ACK should satisfy:

    - IMPORT_REGION_ACK.success = True
    - Length of regions = 10
    - Last region ID = 30

DS9_REGION_EXPORT
~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/DS9_REGION_EXPORT.test.ts>`__.

This test verifies that hand-created regions can be exported to DS9 region format (.reg) and re-imported correctly. It creates 16 regions programmatically (points, rectangles, ellipses, and polygons with various rotations), exports them to both world and pixel coordinate files, and re-imports them.

1. Frontend sends: **CLOSE_FILE** (``CloseFile``) and **OPEN_FILE** (``OpenFile``)

   .. code-block:: protobuf

     directory = "set_QA"
     file = "M17_SWex.image"
     hdu = ""
     file_id = 0
     render_mode = RASTER

2. Backend returns: **OPEN_FILE_ACK** (``OpenFileAck``) and **REGION_HISTOGRAM_DATA**

:red-text:`Check 1:` the OPEN_FILE_ACK should satisfy:

   - OPEN_FILE_ACK.success = True

**Create 16 regions programmatically:**

3. Frontend sends: **SET_REGION** (``SetRegion``) 16 times for the following region types:

   - Region 1: POINT at (-109.579, 618.563)
   - Region 2: RECTANGLE at (-114.748, 508.708), size (90.468, 90.468), rotation = 0
   - Region 3: RECTANGLE at (-114.748, 332.941), size (170.597, 64.62), rotation = 0
   - Region 4: RECTANGLE at (-126.38, 167.512), size (149.919, 38.772), rotation = 45
   - Region 5: ELLIPSE at (758.918, 634.071), semi-axes (62.035, 62.035), rotation = 0
   - Region 6: ELLIPSE at (751.163, 444.088), semi-axes (29.725, 93.053), rotation = 0
   - Region 7: ELLIPSE at (749.871, 290.291), semi-axes (25.848, 84.006), rotation = 45
   - Region 8: POLYGON with vertices (757.626, 184.314), (698.175, 66.7051), (831.293, 106.769)
   - Regions 9-16: second set (POINT, RECTANGLE x3, ELLIPSE x3, POLYGON)

:red-text:`Check 2:` all SET_REGION_ACK should satisfy:

   - All SET_REGION_ACK.success = True

**Export to world coordinates:**

4. Frontend sends: **EXPORT_REGION** (``ExportRegion``)

   .. code-block:: protobuf

     directory = "<save_subdirectory>"
     file = "M17_SWex_handMadeRegions_world.reg"
     type = DS9_REG
     coord_type = WORLD
     file_id = 0

5. Backend returns: **EXPORT_REGION_ACK** (``ExportRegionAck``)

:red-text:`Check 3:` the EXPORT_REGION_ACK should satisfy:

   - EXPORT_REGION_ACK.success = True
   - EXPORT_REGION_ACK.contents = []

**Export to pixel coordinates:**

6. Frontend sends: **EXPORT_REGION** (``ExportRegion``)

   .. code-block:: protobuf

     directory = "<save_subdirectory>"
     file = "M17_SWex_handMadeRegions_pix.reg"
     type = DS9_REG
     coord_type = PIXEL
     file_id = 0

7. Backend returns: **EXPORT_REGION_ACK** (``ExportRegionAck``)

:red-text:`Check 4:` the EXPORT_REGION_ACK should satisfy:

   - EXPORT_REGION_ACK.success = True
   - EXPORT_REGION_ACK.contents = []

**Re-import exported world coordinate file:**

8. Frontend sends: **IMPORT_REGION** (``ImportRegion``)

   .. code-block:: protobuf

     directory = "<save_subdirectory>"
     file = "M17_SWex_handMadeRegions_world.reg"
     type = DS9_REG
     group_id = 0

9. Backend returns: **IMPORT_REGION_ACK** (``ImportRegionAck``)

:red-text:`Check 5:` the IMPORT_REGION_ACK should satisfy:

   - IMPORT_REGION_ACK.success = True
   - Length of regions = 16
   - Last region ID = 32

**Re-import exported pixel coordinate file:**

10. Frontend sends: **IMPORT_REGION** (``ImportRegion``)

    .. code-block:: protobuf

      directory = "<save_subdirectory>"
      file = "M17_SWex_handMadeRegions_pix.reg"
      type = DS9_REG
      group_id = 0

11. Backend returns: **IMPORT_REGION_ACK** (``ImportRegionAck``)

:red-text:`Check 6:` the IMPORT_REGION_ACK should satisfy:

    - IMPORT_REGION_ACK.success = True
    - Length of regions = 16
    - Last region ID = 48
