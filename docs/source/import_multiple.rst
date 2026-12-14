Import Multiple
---------------

.. uml::

    skinparam style strictuml
    hide footbox
    title Import Multiple Files workflow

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

    User -> Frontend: Import catalog/region files
    activate Frontend

    loop For each file
        Frontend -> Backend : 3. OPEN_CATALOG_FILE / IMPORT_REGION
        activate Backend
        Frontend <--[#red] Backend : <font color="red">4. OPEN_CATALOG_FILE_ACK / IMPORT_REGION_ACK [Check 1]</font>
        deactivate Backend
    end

    User <-- Frontend: Files imported
    deactivate Frontend

    User -> Frontend: Import invalid file
    activate Frontend
    Frontend -> Backend : 5. OPEN_CATALOG_FILE / IMPORT_REGION (an image)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">6. Error response [Check 2]</font>
    deactivate Backend
    deactivate Frontend

IMPORT_MULTIPLE_CATALOG
~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/IMPORT_MULTIPLE_CATALOG.test.ts>`__.

This test verifies the import of several catalog files over one image, one after another, as the
frontend does when several files are selected in its file browser: four VOTables of the same 29
sources, each in another coordinate system. Once all four are open, each has to still answer for
itself: opening the next one must not replace it.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for
   ``set_QA/carta_artificial_catalog/Gaussian_J2000.fits``

:red-text:`Check 1:` OPEN_FILE_ACK.success = True and OPEN_FILE_ACK.file_info.name =
"Gaussian_J2000.fits", and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **OPEN_CATALOG_FILE** for each catalog in ``set_QA/carta_artificial_catalog``, with
   ``preview_data_size = 50``, as the frontend asks for:

   .. code-block:: text

     artificial_catalog_B1950.xml     file_id = 101
     artificial_catalog_Ecliptic.xml  file_id = 102
     artificial_catalog_Galactic.xml  file_id = 103
     artificial_catalog_J2000.xml     file_id = 104

:red-text:`Check 2:` each OPEN_CATALOG_FILE_ACK has success = True, no message, its file id, and:

   - file_info: its name, type = VOTable, its size (113559, 113564, 113534 and 113559 bytes), and the
     coordinate system of its COOSYS:

     .. code-block:: text

       B1950     system = "FK4",      equinox = "1950", epoch = "B1950"
       Ecliptic  system = "Ecliptic", equinox = "2000", epoch = "J2000"
       Galactic  system = "Galactic", equinox = "2000", epoch = "J2000"
       J2000     system = "FK5",      equinox = "2000", epoch = "J2000"

   - data_size = 29, 235 headers, and preview_data of 235 columns of all 29 rows

:red-text:`Check 3:` the four previews give the sources at different positions, in columns 4 and 5
(RA_d and DEC_d)

3. Frontend sends: **CATALOG_FILTER_REQUEST** for each of the four catalogs, now all open, of columns
   0 to 5, rows 0 to 28, with no filter

:red-text:`Check 4:` each request draws one CATALOG_FILTER_RESPONSE of its own file id, with
subset_data_size = 29, subset_end_index = 29, filter_data_size = 29, request_end_index = 29 and
progress = 1, whose columns hold the rows its preview gave

4. Frontend sends: **CATALOG_FILE_INFO_REQUEST**, then **OPEN_CATALOG_FILE**, for the image
   ``Gaussian_J2000.fits``

:red-text:`Check 5:` both fail with the message "File does not contain a FITS table!"

IMPORT_MULTIPLE_REGION
~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/IMPORT_MULTIPLE_REGION.test.ts>`__.

This test verifies the import of several region files into one image, one after another, as the
frontend does when several files are selected in its file browser: a CRTF and a DS9 file, each in
pixel and in world coordinates, all four holding the same 16 regions.

The DS9 files are the ``_v4`` ones. The older ``M17_SWex_regionSet1_pix.reg`` and
``M17_SWex_regionSet1_world.reg`` were written by CARTA 1.4, whose DS9 export was off: imported, their
regions are 1 to 86 pixels from these.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for ``set_QA/M17_SWex.image``
   as file 100

:red-text:`Check 1:` OPEN_FILE_ACK.success = True, file_id = 100, and file_info.name =
"M17_SWex.image", and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **IMPORT_REGION** with ``group_id = 100`` for each file in ``set_QA/regionTest``,
   in turn:

   .. code-block:: text

     M17_SWex_regionSet1_pix.crtf      CRTF
     M17_SWex_regionSet1_world.crtf    CRTF
     M17_SWex_regionSet1_pix_v4.reg    DS9_REG
     M17_SWex_regionSet1_world_v4.reg  DS9_REG

:red-text:`Check 2:` each IMPORT_REGION_ACK has success = True and no message, and adds its 16 regions
after those already there: regions 1 to 16, 17 to 32, 33 to 48 and 49 to 64. They are the 16 regions
of ``M17_SWex_regionSet1_pix.crtf`` (2 points, 6 rectangles, 6 ellipses and 2 polygons, with rotations
0 and 45), in order:

   - with the same types, the same number of control points, and control points and rotations
     exactly as in that file (as float32) for the file itself, and within 0.06 pixel for the others.
     The files were written by different CARTA versions, and the world CRTF file differs from the
     pixel one by up to 0.05 pixel

   - with the file's style: color = "green", line_width = 1 and dash list [0] (the CRTF line style,
     solid) from the CRTF files; color = "#2EE6D6" and line_width = 2 from the DS9 files

3. Frontend sends: **IMPORT_REGION** of the image ``set_QA/M17_SWex.image``, as type CASA

:red-text:`Check 3:` the import fails with the message "Region importer failed."

4. Frontend sends: **IMPORT_REGION** of ``set_QA/missing-region.crtf``, which does not exist, as type CRTF

:red-text:`Check 4:` the import fails with the message "Import region failed: File missing-region.crtf
does not exist."
