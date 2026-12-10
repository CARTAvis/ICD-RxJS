File List Progress
------------------

.. uml::

    skinparam style strictuml
    hide footbox
    title File list progress workflow

    actor User

    box "Client-side" #EDEDED
            participant Frontend
    end box

    box "Server-side" #lightblue
        participant Backend
    end box

    User -> Frontend: Browse large folder
    activate Frontend
    Frontend -> Backend : 1. FILE_LIST_REQUEST
    activate Backend
    Frontend <--[#red] Backend : <font color="red">2. LIST_PROGRESS (after 6 s, then every 3 s) [Check 3]</font>
    Frontend <--[#red] Backend : <font color="red">3. FILE_LIST_RESPONSE [Check 1]</font>
    deactivate Backend
    User <-- Frontend: Displays file list
    deactivate Frontend

    == Cancellation ==

    User -> Frontend: Browse large folder
    activate Frontend
    Frontend -> Backend : 4. FILE_LIST_REQUEST
    activate Backend
    Frontend -> Backend : 5. STOP_FILE_LIST
    deactivate Backend
    User <-- Frontend: Loading cancelled
    deactivate Frontend

    Frontend -> Backend : 6. FILE_LIST_REQUEST (different folder)
    activate Backend
    Frontend <--[#red] Backend : <font color="red">7. FILE_LIST_RESPONSE, and none for step 4 [Check 3]</font>
    deactivate Backend

How the backend reports progress
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

While it lists a folder, the backend sends **LIST_PROGRESS** (``ListProgress``) once the listing has run
for more than 5 whole seconds, then each time more than 2 whole seconds have passed since the last one:
in practice at 6 s, 9 s, 12 s and so on. Each one gives ``file_list_type = Image``, the number of
entries in the folder (``total_count``), the number checked so far (``checked_count``), and their
ratio (``percentage``, from 0 to 1).

A listing which ends sooner sends none. ``set_QA/set_lotsFiles2`` has about 45,000 entries and lists in
about 3 s on a fast machine, so the tests cannot count on LIST_PROGRESS arriving.

A listing stopped by **STOP_FILE_LIST** (``StopFileList``) sends no FILE_LIST_RESPONSE at all. The
frontend offers to stop only once LIST_PROGRESS has arrived.

The backend lists one folder at a time, for every session, and goes on listing after the client gives
up. So both tests send STOP_FILE_LIST for any listing which runs out of time, and, once a listing has
failed, send no other listing of the large folder: otherwise the backend would still be busy when
the next request, or the next test, arrives. The first listing of the folder in each test may find
the file system cache cold, so it is allowed 120000 ms, and up to 180000 ms as long as a LIST_PROGRESS
has arrived in the last 10000 ms; later ones, 60000 ms. The tests log each request, LIST_PROGRESS,
response and stop as it happens, prefixed ``[FILE_LIST]``.

The backend sends each LIST_PROGRESS under the request id of the FILE_LIST_REQUEST it reports on. The
tests record each one with its id, and keep watching for 500 ms after the response, so that one which
comes late, or under another listing's id, is caught.

The tests send each directory under the base folder (``$BASE``), and the backend echoes it relative to
its top-level folder. So a response's directory and parent are compared with the directories the tests
sent, which holds wherever the base folder is.

FILE_LIST_PROGRESS_COMPLETE
~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/FILE_LIST_PROGRESS_COMPLETE.test.ts>`__.

This test verifies a listing of a folder of many files, run to the end, as the file browser requests it.
The Content listing is checked against the AllFiles listing of the same folder, which lists every
entry, so the test holds for any copy of the folder.

1. Frontend sends: **FILE_LIST_REQUEST** (``FileListRequest``), recording every LIST_PROGRESS

   .. code-block:: protobuf

     directory = "<base path>/set_QA/set_lotsFiles2"
     filter_mode = Content

:red-text:`Check 1:` FILE_LIST_RESPONSE arrives within 120000 ms (180000 ms while LIST_PROGRESS keeps
arriving), with success = True, no message, directory = "<base path>/set_QA/set_lotsFiles2" and
parent = "<base path>/set_QA"

2. Frontend sends: **FILE_LIST_REQUEST** for the same folder with ``filter_mode = AllFiles``, which has
   to arrive within 60000 ms

:red-text:`Check 2:` the AllFiles listing succeeds and holds both FITS files and text, region, Python or
log files. Against it, the Content listing has to satisfy:

   - every entry is an entry of the folder, listed once, and none is hidden
   - every subdirectory is a folder
   - every file is a FITS, CASA, MIRIAD or HDF5 image; no ``.txt``, ``.crtf``, ``.py``, ``.log`` or
     ``.last`` file is listed
   - every FITS file of the folder (``*.fits`` and ``*.fits copy``) is listed, as FITS

:red-text:`Check 3:` for each of the two listings, Content and AllFiles, no LIST_PROGRESS arrived under
another request id, and each one which arrived under the listing's own id:

   - came before the FILE_LIST_RESPONSE, and none in the 500 ms after it; the first no sooner than
     5000 ms
   - has file_list_type = Image and the same total_count, at least the number of entries AllFiles lists
   - has a checked_count larger than the one before and at most total_count
   - has percentage = checked_count / total_count

   A listing need not have sent any. The backend starts its clock only once it has counted the
   folder's entries, so how long the client waited does not show that the timed part ran past 5 s.

3. Frontend sends: **FILE_LIST_REQUEST** for ``set_QA``

:red-text:`Check 4:` FILE_LIST_RESPONSE arrives within 1200 ms, with success = True, directory =
"<base path>/set_QA", and ``set_lotsFiles2`` among its subdirectories

FILE_LIST_PROGRESS_CANCELLATION
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/FILE_LIST_PROGRESS_CANCELLATION.test.ts>`__.

This test verifies STOP_FILE_LIST in the middle of a listing. Since LIST_PROGRESS may never arrive,
the test times the stop: it learns how long a listing takes, then stops one a third of the way through.

1. Frontend sends: **FILE_LIST_REQUEST** for ``set_QA/set_lotsFiles2`` with ``filter_mode = Content``,
   twice, each run to the end

:red-text:`Check 1:` both succeed, the first within 120000 ms (180000 ms while LIST_PROGRESS keeps
arriving) and the second within 60000 ms, with the
same number of files and subdirectories. The shorter of the two, T, has to be at least 300 ms.

2. Frontend sends: **FILE_LIST_REQUEST** for ``set_QA/set_lotsFiles2`` again, then, after T / 3 (at
   least 100 ms), **STOP_FILE_LIST**

   .. code-block:: protobuf

     file_list_type = Image

   A stop sent before the backend starts the listing would be lost: the backend clears the stop
   flag when a listing starts.

3. Frontend sends: **FILE_LIST_REQUEST** for ``set_QA``

:red-text:`Check 2:` FILE_LIST_RESPONSE succeeds with directory = "<base path>/set_QA" less than T after step 2's
request. The backend lists one folder at a time, so this shows the stopped listing ended early.

:red-text:`Check 3:` no FILE_LIST_RESPONSE arrives for step 2's request, even 2 T + 1000 ms after it

4. Frontend sends: **FILE_LIST_REQUEST** for ``set_QA/set_lotsFiles2`` again, then for ``set_QA``

:red-text:`Check 4:` the first runs to the end within 60000 ms, with as many files as in step 1, so the stop does not
carry over, and the second succeeds within 1200 ms
