Region Analysis Concurrency
---------------------------

These tests send region messages in bursts, as a user does when dragging, deleting and redrawing a
region, while the backend calculates the region's statistics, histogram and spectral profile on
worker threads. They come from `carta-backend issue 1641 <https://github.com/CARTAvis/carta-backend/issues/1641>`__
and `pull request 1708 <https://github.com/CARTAvis/carta-backend/pull/1708>`__.

They are not in a CI stage yet: the spectral tests need a cube that is not among the test images.
Make it with ``scripts/make_spectral_test_cube.py set_QA/cube_600x600x1000.fits``.

REGION_ANALYSIS_REMOVE_RECREATE_STRESS
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/REGION_ANALYSIS_REMOVE_RECREATE_STRESS.test.ts>`__.

On ``HD163296_CO_2_1.fits``, with statistics and histogram requirements set, 40 rounds of: 15
**SET_REGION** moves without waiting, **REMOVE_REGION**, then a new region with **SET_REGION** and
its requirements again. Each round's **SET_REGION_ACK** must come within 10 s, and the backend must
still answer after the last round.

Environment variables: ``ICD_STRESS_ROUNDS``, ``ICD_STRESS_MOVES``, ``ICD_STRESS_FILE``,
``ICD_STRESS_STATS=0`` or ``ICD_STRESS_HISTOGRAM=0`` to leave one out, and ``ICD_STRESS_REMOVE=0`` to
move the region without removing it.

REGION_ANALYSIS_LAST_RESULT_AFTER_MOVES
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/REGION_ANALYSIS_LAST_RESULT_AFTER_MOVES.test.ts>`__.

Two regions that never move give the reference **REGION_STATS_DATA** and **REGION_HISTOGRAM_DATA**
of two positions. A third region then gets 20 bursts of 20 **SET_REGION** moves between the two
positions, each burst ending on one of them. When the backend goes quiet, the last statistics and
histogram it sent for the region must equal the reference of the final position.

REGION_SPECTRAL_PROFILE_SECOND_REQUEST
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/REGION_SPECTRAL_PROFILE_SECOND_REQUEST.test.ts>`__.

On ``cube_600x600x1000.fits``, **SET_SPECTRAL_REQUIREMENTS** asks for Mean of a large rectangle,
and 0.6 s later, while Mean is still being calculated, for Mean and RMS. The first
**SPECTRAL_PROFILE_DATA** with RMS must come within 1.5 s of the second request, with progress below
1: the second request gets partial profiles as the first one does.

REGION_SPECTRAL_PROFILE_REMOVE_WHILE_WAITING
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/REGION_SPECTRAL_PROFILE_REMOVE_WHILE_WAITING.test.ts>`__.

As above, Mean and then Mean and RMS are requested, and 1.5 s later the region is removed
(``ICD_SPECTRAL_ACTION=remove``, the default) or moved (``ICD_SPECTRAL_ACTION=move``). The next
**SET_REGION_ACK** must come within 1 s. After a remove, no profiles may come more than 1 s later.
After a move, every profile must carry Mean and RMS: only the moved region's requirement is
calculated, not the earlier request a second time.
