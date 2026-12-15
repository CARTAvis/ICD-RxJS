Match Stats
-----------

.. uml::

    skinparam style strictuml
    hide footbox
    title Match Stats workflow

    actor User

    box "Client-side" #EDEDED
            participant Frontend
    end box

    box "Server-side" #lightblue
        participant Backend
    end box

    User -> Frontend: Open the reference and matched images
    activate Frontend
    Frontend -> Backend : 1. OPEN_FILE (x2)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">2. OPEN_FILE_ACK (x2) [Check 1]</font>
    deactivate Backend
    deactivate Frontend

    User -> Frontend: Set regions on the reference
    activate Frontend
    Frontend -> Backend : 3. SET_REGION (x4)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">4. SET_REGION_ACK (x4) [Check 2]</font>
    deactivate Backend

    loop each region
    Frontend -> Backend : 5. SET_STATS_REQUIREMENTS of file 0
    activate Backend
    Frontend <--[#red] Backend : <font color="red">6. REGION_STATS_DATA of file 0 [Check 3]</font>
    deactivate Backend
    Frontend -> Backend : 7. SET_STATS_REQUIREMENTS of file 1
    activate Backend
    Frontend <--[#red] Backend : <font color="red">8. REGION_STATS_DATA of file 1 [Check 4]</font>
    deactivate Backend
    end
    User <-- Frontend: Displays matched statistics
    deactivate Frontend

The four MATCH_STATS tests share their steps; only the images and regions differ.

The frontend keeps the regions of matched images on the reference image: SET_REGION names the
reference file, and the statistics widget of a matched image asks for that region's statistics with
the matched image's file id. The backend applies the region to the matched image through the world
coordinates of both. Here the matched image is the reference image in another format, so the region
has to cover the same pixels of the same data, and give the same statistics.

Each matched format is tested in a session of its own.

1. Frontend sends: **OPEN_FILE** of the reference image as file 0, and of the matched image as file 1

:red-text:`Check 1:` each OPEN_FILE_ACK succeeds with its file id and name, and the image has its shape

2. Frontend sends: **SET_REGION** of four new regions (region_id = -1) on file 0

:red-text:`Check 2:` the SET_REGION_ACKs succeed with region ids 1 to 4

3. For each region, Frontend sends: **SET_STATS_REQUIREMENTS** of file 0, then of file 1, each awaited,
   with the statistics the frontend's statistics widget asks for

   .. code-block:: text

     stats_configs = [{coordinate: "z", stats_types: [NumPixels, Sum, FluxDensity, Mean, RMS, Sigma,
                                                       SumSq, Min, Max, Extrema]}]

:red-text:`Check 3:` REGION_STATS_DATA of file 0 is of the file and region, of channel 0 and Stokes 0,
with each statistic asked for once, all finite, and NumPixels the pixels the region covers (listed for
each test below; none of them is NaN)

:red-text:`Check 4:` REGION_STATS_DATA of file 1 has the same NumPixels, and each other statistic the
value of file 0 to 1 part in 10\ :sup:`12` (the order of summing can differ between formats), except
where a test allows more

A rectangle includes the pixels whose centres are on its edges.

MATCH_STATS
~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/MATCH_STATS.test.ts>`__.

This test verifies the statistics of regions inside the image. It follows the steps above with ``HD163296_CO_2_1.fits`` (432 x 432 x 250) as the
reference, matched with ``HD163296_CO_2_1.image`` and ``HD163296_CO_2_1.hdf5``. The regions, and the pixels each covers on the reference image:

   .. code-block:: text

     1. rectangle: [{x: 250, y: 200}, {x: 300, y: 300}], rotation = 0: 90601 (301 x 301) pixels
     2. rectangle: [{x: 350, y: 350}, {x: 100, y: 150}], rotation = 25: 14922 pixels
     3. ellipse: [{x: 150, y: 150}, {x: 60, y: 100}], rotation = 25: 18847 pixels
     4. polygon: [{x: 100, y: 150}, {x: 400, y: 400}, {x: 300, y: 30}], rotation = 0: 43051 pixels

MATCH_STATS_BORDERLINE
~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/MATCH_STATS_BORDERLINE.test.ts>`__.

This test verifies the statistics of regions on the edges of the image. It follows the steps above with ``HD163296_CO_2_1.fits`` (432 x 432 x 250) as the
reference, matched with ``HD163296_CO_2_1.image`` and ``HD163296_CO_2_1.hdf5``. The regions, and the pixels each covers on the reference image:

   .. code-block:: text

     1. rectangle on the bottom edge: [{x: 200, y: 150}, {x: 300, y: 300}], rotation = 0: 90601 (301 x 301) pixels
     2. rectangle near the top right corner: [{x: 354, y: 343}, {x: 100, y: 150}], rotation = 25: 14997 pixels
     3. ellipse over the left edge: [{x: 110, y: 250}, {x: 100, y: 200}], rotation = 45: 56892 pixels
     4. polygon with a vertex near the top right corner: [{x: 100, y: 150}, {x: 429, y: 429}, {x: 300, y: 30}], rotation = 0: 47663 pixels

The part of a region outside the image is left out, on the reference and on the matched image alike.

MATCH_STATS_WIDE
~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/MATCH_STATS_WIDE.test.ts>`__.

This test verifies the statistics of regions on a wide-field image. It follows the steps above with ``casa_wideField.fits`` (3600 x 2400 x 1, 60° x 40° of sky in a SIN projection) as the
reference, matched with ``casa_wideField.image``. The regions, and the pixels each covers on the reference image:

   .. code-block:: text

     1. rectangle on the left edge: [{x: 400, y: 1800}, {x: 800, y: 800}], rotation = 0: 641601 (801 x 801) pixels
     2. rectangle: [{x: 1800, y: 800}, {x: 1000, y: 1000}], rotation = 45: 1001113 pixels
     3. ellipse: [{x: 1800, y: 1300}, {x: 230, y: 300}], rotation = 22: 216777 pixels
     4. polygon: [{x: 3300, y: 1300}, {x: 3400, y: 120}, {x: 2200, y: 100}], rotation = 0: 709071 pixels

MATCH_STATS_WIDE_BORDERLINE
~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/MATCH_STATS_WIDE_BORDERLINE.test.ts>`__.

This test verifies the statistics of regions over the edges of a wide-field image. It follows the steps above with ``casa_wideField.fits`` (3600 x 2400 x 1) as the
reference, matched with ``casa_wideField.image``. The regions, and the pixels each covers on the reference image:

   .. code-block:: text

     1. rectangle over the bottom edge: [{x: 300.25, y: 199.75}, {x: 400, y: 400}], rotation = 0: 160000 (400 x 400) pixels
     2. rectangle over the bottom edge: [{x: 1800, y: 659.2}, {x: 1000, y: 1000}], rotation = 25: 999991 pixels
     3. ellipse over the top and bottom edges: [{x: 1800, y: 1200}, {x: 800, y: 2000}], rotation = 330: 5016999 pixels
     4. polygon with a vertex below the bottom edge: [{x: 3500, y: 1300}, {x: 3599, y: -1.5}, {x: 2200, y: 100}], rotation = 0: 905441 pixels

The first rectangle's edges are off pixel centres, so no row or column is a tie: it covers pixels
101 to 500 in x and 0 to 399 in y.

Applied to the matched image, regions 2, 3 and 4 can gain or lose a pixel or two where they cross the
edge: a point on the edge, converted to world coordinates and back, can fall either side of a pixel
centre, and which side depends on the platform's floating point. For them, Check 4 allows NumPixels to differ by up to 2, and each other statistic by up to 1 part in
10\ :sup:`5`.
