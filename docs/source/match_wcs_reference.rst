Match WCS Reference
===================

.. uml::

    skinparam style strictuml
    hide footbox
    title Match WCS Reference workflow

    actor User

    box "Client-side" #EDEDED
            participant Frontend
    end box

    box "Server-side" #lightblue
        participant Backend
    end box

    Frontend -> Backend : 1. OPEN_FILE (match-source.fits, match-target.fits)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">2. OPEN_FILE_ACK [Check 1]</font>
    deactivate Backend

    User -> Frontend: Set point, rectangle or ellipse on source grid
    Frontend -> Backend : 3. SET_REGION (file 0)
    activate Backend
    Frontend <-- Backend : 4. SET_REGION_ACK
    deactivate Backend

    Frontend -> Backend : 5. SET_SPECTRAL_REQUIREMENTS / SET_STATS_REQUIREMENTS (file 0, file 1)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">6. SPECTRAL_PROFILE_DATA / REGION_STATS_DATA [Check 2]</font>
    deactivate Backend

    User -> Frontend: Play matched animation
    Frontend -> Backend : 7. START_ANIMATION (matchedFrames)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">8. RASTER_TILE_DATA + REGION_STATS_DATA [Check 3]</font>
    Frontend -> Backend : 9. ANIMATION_FLOW_CONTROL / STOP_ANIMATION
    deactivate Backend

MATCH_WCS_REFERENCE
~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/MATCH_WCS_REFERENCE.test.ts>`__.

This test verifies cross-image spatial WCS mapping and backend ``matchedFrames`` animation handling using synthetic 16 × 16 cubes staged from ``src/test/fixtures/match-source.fits`` (7 channels) and ``src/test/fixtures/match-target.fits`` (8 channels, rotated 30°, 0.8 arcsec pixels, shifted ``CRPIX``) against Astropy references in ``src/test/fixtures/matching.json``.

1. Frontend sends **OPEN_FILE** via ``openFixtureImage`` for ``match-source.fits`` (``file_id = 0``) and ``match-target.fits`` (``file_id = 1``), staging both fixtures locally when a backend root is accessible.

:red-text:`Check 1:` both files open with shapes ``16 × 16 × 7`` and ``16 × 16 × 8``.

2. For four source points, two source rectangles (one inside the target grid and one clipped by its boundary), and a circle, an ellipse and a tilted ellipse, Frontend sets the region on file 0 (``SET_REGION``) and requests **SET_SPECTRAL_REQUIREMENTS** / **SET_STATS_REQUIREMENTS** on file 0 and file 1.

:red-text:`Check 2:` point profiles on file 1 match the nearest target pixel spectrum in ``matching.json``; rectangle and ellipse counts, extrema, sums, and means on both files match the independent Astropy reprojections at every channel. The source and the target are separate tests for the ellipses: a backend that keeps the pixel angle of an ellipse, instead of turning it with the sky, fails only for the two non-circular ellipses on the target.

3. After moving file 0 to channel 6 and subscribing to stats on file 1, Frontend sends **START_ANIMATION** over channels 0–5 with ``matchedFrames: { 1: { frameNumbers: [2.49, 2.51, NaN, 7.6, -0.6] } }``. The list has five entries for six frames, so offset 5 has none.

:red-text:`Check 3:` as animation flow control completes through active channel 5, file 1 emits stats updates only for frames ``[2, 3, 7, 0]`` (rounding down and up, skipping ``NaN``, and clamping to ``[0, 7]``) with means matching ``matching.json``. A backend that read ``NaN`` as channel 0 would visit 0 before 7. After the animation stops, Frontend sends **SET_STATS_REQUIREMENTS** for file 1 again, and the reply is on channel 0: the missing offset 5 left file 1 where offset 4 put it.
