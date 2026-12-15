Match Spatial
-------------

.. uml::

    skinparam style strictuml
    hide footbox
    title Match Spatial workflow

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

    loop each image
    User -> Frontend: Move the cursor
    activate Frontend
    Frontend -> Backend : 3. SET_CURSOR
    activate Backend
    Frontend <--[#red] Backend : <font color="red">4. SPATIAL_PROFILE_DATA, no profiles [Check 2]</font>
    Frontend -> Backend : 5. SET_SPATIAL_REQUIREMENTS
    Frontend <--[#red] Backend : <font color="red">6. SPATIAL_PROFILE_DATA [Check 3, 4]</font>
    deactivate Backend
    deactivate Frontend
    end

    User -> Frontend: Set a point region
    activate Frontend
    Frontend -> Backend : 7. SET_REGION
    activate Backend
    Frontend <--[#red] Backend : <font color="red">8. SET_REGION_ACK [Check 5]</font>
    deactivate Backend
    deactivate Frontend

    loop each image
    Frontend -> Backend : 9. SET_SPATIAL_REQUIREMENTS
    activate Backend
    Frontend <--[#red] Backend : <font color="red">10. SPATIAL_PROFILE_DATA [Check 6]</font>
    deactivate Backend
    end
    User <-- Frontend: Displays matched profiles

MATCH_SPATIAL
~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/MATCH_SPATIAL.test.ts>`__.

This test verifies the spatial profiles of the cursor and of a point region on images matched in space.

The frontend keeps the regions of matched images on the reference image: SET_REGION names the
reference file, and a widget of a matched image asks for that region's profiles or statistics with the
matched image's file id. The backend applies the region to the matched image through the world
coordinates of both. The cursor is not matched by the backend: the frontend converts it and sends
SET_CURSOR in the pixels of the image under it.

The four images share their spatial coordinates (432 x 432 pixels), so a position on the sky is the
same pixel in all of them. The test runs twice, with the copy of the CO cube as CASA and as HDF5.

1. Frontend sends: **OPEN_FILE** of four images

   .. code-block:: text

     file_id = 100: HD163296_CO_2_1.fits    (250 channels)
     file_id = 101: HD163296_13CO_2-1.fits  (110 channels)
     file_id = 102: HD163296_C18O_2-1.fits  (150 channels)
     file_id = 103: HD163296_CO_2_1.image or HD163296_CO_2_1.hdf5 (250 channels)

:red-text:`Check 1:` each OPEN_FILE_ACK succeeds with its file id and name, and the image has its shape

2. For each file, Frontend sends: **SET_CURSOR** at (200, 200)

:red-text:`Check 2:` each file sends SPATIAL_PROFILE_DATA of its file and region 0 (the cursor), at
(200, 200), with the value there (listed in Check 3) and no profiles, as the cursor has no requirements
yet. The test waits for it before step 3: the backend handles SET_CURSOR and SET_SPATIAL_REQUIREMENTS on
separate threads, and both use the frame's cursor requirements, which nothing guards.

3. For each file, Frontend sends: **SET_SPATIAL_REQUIREMENTS** of region 0

   .. code-block:: text

     spatial_profiles = [{coordinate: "x", mip: 1}, {coordinate: "y", mip: 1}]

:red-text:`Check 3:` each file sends SPATIAL_PROFILE_DATA of its file and region 0, at (200, 200) of
channel 0 and Stokes 0, with x and y profiles from 0 to 432, 432 values each, which hold the cursor
value at index 200. The cursor values are:

   - file 100 and 103: -0.0023265306372195482
   - file 101: -0.003293930785730481
   - file 102: 0.00045203242916613817

:red-text:`Check 4:` the value and profiles of file 103 are those of file 100

4. Frontend sends: **SET_REGION** of a point at (200, 200) on file 100

:red-text:`Check 5:` SET_REGION_ACK succeeds with region id 1

5. For each file, Frontend sends: **SET_SPATIAL_REQUIREMENTS** of region 1, with the profiles of step 3

:red-text:`Check 6:` each file sends SPATIAL_PROFILE_DATA of its file and region 1, at (200, 200), with
the value and x and y profiles of the cursor on that file
