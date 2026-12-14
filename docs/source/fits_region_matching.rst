FITS Region Matching
--------------------

.. uml::

    skinparam style strictuml
    hide footbox
    title FITS region export/import matching workflow

    actor User

    box "Client-side" #EDEDED
            participant Frontend
    end box

    box "Server-side" #lightblue
        participant Backend
    end box

    User -> Frontend: Open FITS image
    activate Frontend
    Frontend -> Backend : 1. OPEN_FILE
    activate Backend
    Frontend <--[#red] Backend : <font color="red">2. OPEN_FILE_ACK [Check 1]</font>
    deactivate Backend
    User <-- Frontend: Displays image
    deactivate Frontend

    User -> Frontend: Create regions
    activate Frontend
    Frontend -> Backend : 3. SET_REGION (x6)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">4. SET_REGION_ACK [Check 2]</font>
    deactivate Backend
    User <-- Frontend: Displays regions
    deactivate Frontend

    User -> Frontend: Export regions
    activate Frontend
    Frontend -> Backend : 5. EXPORT_REGION
    activate Backend
    Frontend <--[#red] Backend : <font color="red">6. EXPORT_REGION_ACK [Check 3]</font>
    Frontend -> Backend : REGION_FILE_INFO_REQUEST
    Frontend <--[#red] Backend : <font color="red">REGION_FILE_INFO_RESPONSE [Check 3]</font>
    deactivate Backend
    deactivate Frontend

    User -> Frontend: Re-import regions
    activate Frontend
    Frontend -> Backend : 7. IMPORT_REGION
    activate Backend
    Frontend <--[#red] Backend : <font color="red">8. IMPORT_REGION_ACK [Check 4]</font>
    deactivate Backend
    User <-- Frontend: Displays re-imported regions
    deactivate Frontend

FITS_REGION_EXPORT_IMPORT_MATCHING
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/FITS_REGION_EXPORT_IMPORT_MATCHING.test.ts>`__.

This test verifies that regions set on an image, exported to a CRTF file in world coordinates and
imported again, come back where they were set. The steps are shared with
FITS_DS9_REGION_EXPORT_IMPORT_MATCHING, in ``src/test/FitsRegionMatchingHelpers.ts``.

The steps run three times, each in a session of its own: on ``M17_SWex.fits``, ``M17_SWex.image``
(CASA) and ``M17_SWex.hdf5``. The world coordinates are those of the image's WCS, which is the same
in all three. Below, ``<format>`` is ``fits``, ``image`` or ``hdf5``.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for the image, as file 0

:red-text:`Check 1:` OPEN_FILE_ACK.success = True, OPEN_FILE_ACK.file_info.name is the image's name
and its type is FITS, CASA or HDF5, and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **SET_REGION** with ``file_id = 0`` and ``region_id = -1`` for each of 6 regions:

   - a point at (262.071716, 377.173907)
   - a rectangle at (224.531619, 503.871734), size (154.8529, 319.090825)
   - a rectangle at (120.337412, 180.556298), size (63.217853, 21.904571), rotation 30.5
   - an ellipse at (405.191764, 628.238373), radii (105.581523, 79.772706)
   - an ellipse at (560.828193, 452.093527), radii (34.416208, 12.583119), rotation 30.5
   - a polygon with vertices (419.270873, 367.788882), (330.113142, 285.66992), (431.002154, 177.74214)

:red-text:`Check 2:` each SET_REGION_ACK has success = True, and the regions get ids 1 to 6

3. Frontend sends: **EXPORT_REGION** of regions 1 to 6, each with style color = "#2EE6D6",
   line_width = 2, in world coordinates, to ``M17_SWex_test_world_<format>_<run>.crtf`` in the save folder. ``<run>`` is unique
   to each run, so a file left by an earlier run is never read back, and each format has a file of its
   own

:red-text:`Check 3:`

   - EXPORT_REGION_ACK has success = True, no message and no contents

   - REGION_FILE_INFO_RESPONSE for the file has success = True, type = CRTF, and:

     - the header ``#CRTFv0 CASA Region Text Format version 0``
     - one line per region, in order: ``symbol``, ``centerbox``, ``rotbox`` (the rotated rectangle),
       ``ellipse``, ``ellipse`` and ``poly``, each followed by ``coord=ICRS, corr=[I], linewidth=2,
       linestyle=-, symsize=1, symthick=1, color=2ee6d6, font=Helvetica, fontsize=10, fontstyle=bold,
       usetex=false``

4. Frontend sends: **IMPORT_REGION** of the exported file, with ``group_id = 0``

:red-text:`Check 4:` IMPORT_REGION_ACK has success = True and no message, and holds regions 7 to 12,
which are regions 1 to 6, in order:

   - each with the same type, the same number of control points, and its control points and rotation
     within 0.0005 pixel (and degree) of those set. The exporter writes positions in degrees to 8
     decimals and sizes in arcseconds to 4 decimals, at most 0.00013 pixel at 0.4" per pixel

   - each with color = "#2EE6D6" and line_width = 2

FITS_DS9_REGION_EXPORT_IMPORT_MATCHING
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/FITS_DS9_REGION_EXPORT_IMPORT_MATCHING.test.ts>`__.

The same test as FITS_REGION_EXPORT_IMPORT_MATCHING, with a DS9 region file, also on the three formats.

1. Frontend sends: **CLOSE_FILE** (``file_id = -1``) and **OPEN_FILE** for the image, as file 0

:red-text:`Check 1:` OPEN_FILE_ACK.success = True, OPEN_FILE_ACK.file_info.name is the image's name
and its type is FITS, CASA or HDF5, and REGION_HISTOGRAM_DATA arrives

2. Frontend sends: **SET_REGION** with ``file_id = 0`` and ``region_id = -1`` for each of 6 regions:

   - a point at (262.071716, 377.173907)
   - a rectangle at (224.531619, 503.871734), size (154.8529, 319.090825)
   - a rectangle at (120.337412, 180.556298), size (63.217853, 21.904571), rotation 30.5
   - an ellipse at (405.191764, 628.238373), radii (105.581523, 79.772706)
   - an ellipse at (560.828193, 452.093527), radii (34.416208, 12.583119), rotation 30.5
   - a polygon with vertices (419.270873, 367.788882), (330.113142, 285.66992), (431.002154, 177.74214)

:red-text:`Check 2:` each SET_REGION_ACK has success = True, and the regions get ids 1 to 6

3. Frontend sends: **EXPORT_REGION** of regions 1 to 6, each with style color = "#2EE6D6",
   line_width = 2, in world coordinates, to ``M17_SWex_test_world_<format>_<run>.reg`` in the save folder. ``<run>`` is unique
   to each run, so a file left by an earlier run is never read back, and each format has a file of its
   own

:red-text:`Check 3:`

   - EXPORT_REGION_ACK has success = True, no message and no contents

   - REGION_FILE_INFO_RESPONSE for the file has success = True, type = DS9_REG, and:

     - the header ``# Region file format: DS9 CARTA <version>``, CARTA's global properties line, and
       ``icrs``
     - one line per region, in order: ``point``, ``box``, ``box``, ``ellipse``, ``ellipse`` and
       ``polygon``, each followed by ``# color=#2EE6D6 width=2``

4. Frontend sends: **IMPORT_REGION** of the exported file, with ``group_id = 0``

:red-text:`Check 4:` IMPORT_REGION_ACK has success = True and no message, and holds regions 7 to 12,
which are regions 1 to 6, in order:

   - each with the same type, the same number of control points, and its control points and rotation
     within 0.0005 pixel (and degree) of those set. The exporter writes positions in degrees to 9
     decimals and sizes in arcseconds to 4 decimals, at most 0.00013 pixel at 0.4" per pixel

   - each with color = "#2EE6D6" and line_width = 2
