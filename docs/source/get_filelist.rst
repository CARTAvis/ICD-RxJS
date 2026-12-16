Get File List
-------------

.. uml::

    skinparam style strictuml
    hide footbox
    title Get File List workflow

    actor User

    box "Client-side" #EDEDED
            participant Frontend
    end box

    box "Server-side" #lightblue
        participant Backend
    end box

    User -> Frontend: Browse files
    activate Frontend
    Frontend -> Backend : 1. FILE_LIST_REQUEST
    activate Backend
    Frontend <--[#red] Backend : <font color="red">2. FILE_LIST_RESPONSE [Check 1]</font>
    deactivate Backend
    User <-- Frontend: Displays file list
    deactivate Frontend

GET_FILELIST
~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/GET_FILELIST.test.ts>`__.

This test verifies the file list of the folders the file browser walks through, and that paths which
cannot be listed fail with a message which says why.

Directories are compared as the backend echoes them: relative to its top-level folder. The base
folder may itself be below the top-level folder, so the folders below it are requested, and compared,
with the base folder's path, ``<base path>``, in front. All requests use filter_mode = Content, in which
the backend lists images only.

1. Frontend sends: **FILE_LIST_REQUEST** with ``directory = "$BASE"``

:red-text:`Check 1:` FILE_LIST_RESPONSE has success = True, no message, and the folder ``set_QA``
among its subdirectories. Its directory is ``<base path>``

2. Frontend sends: **FILE_LIST_REQUEST** with ``directory = "<base path>/set_QA"``

:red-text:`Check 2:`

   - FILE_LIST_RESPONSE has success = True and no message; its directory is ``<base path>/set_QA``,
     and its parent ``<base path>``, or ``.`` when the base folder is the top-level folder

   - its files include ``M17_SWex.fits`` (type FITS), ``M17_SWex.image`` (CASA), ``M17_SWex.miriad``
     (MIRIAD) and ``M17_SWex.hdf5`` (HDF5, 185333128 bytes). The CASA and MIRIAD images are folders, but
     are listed as files of their type

   - the size of ``M17_SWex.fits`` is a whole number of 2880-byte FITS blocks, more than its 51200640
     bytes of data. Its header differs between copies of the image (one with 2315 HISTORY cards is 64
     blocks longer than one without), so its exact size is not checked

   - its subdirectories include ``regionTest`` and ``carta_artificial_catalog``, and none of the four
     images

3. Frontend sends: **FILE_LIST_REQUEST** of the save folder, ``<base path>/set_QA/tmp`` (in CI, the
   runner's own folder below it)

:red-text:`Check 3:` FILE_LIST_RESPONSE has success = True, its directory is the save folder, and its
parent the folder above it

4. Frontend sends: **FILE_LIST_REQUEST** of two paths below the base folder which cannot be listed

:red-text:`Check 4:` each request fails with the message:

   - ``<base path>/set_QA/unknown/path``: "File list failed: Directory <base path>/set_QA/unknown/path
     does not exist."
   - ``<base path>/set_QA/M17_SWex.fits``: "File list failed: requested path
     <base path>/set_QA/M17_SWex.fits is not a directory."

5. Frontend sends: **FILE_LIST_REQUEST** of ``.``, the top-level folder, then of ``..``, the folder
   above it

:red-text:`Check 5:` the listing of ``.`` succeeds. The listing of ``..`` must not leave the top-level
folder: it fails with "File list failed: Forbidden path.", or, when the top-level folder is ``/`` (the
backend's default), whose ``..`` is ``/`` itself, it lists the same folders and files as ``.``

GET_FILELIST_ROOTPATH_CONCURRENT
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

See the `source code <https://github.com/CARTAvis/ICD-RxJS/blob/dev/src/test/GET_FILELIST_ROOTPATH_CONCURRENT.test.ts>`__.

This test verifies that multiple concurrent clients (10 connections) all receive identical file lists when querying the root path.

1. 10 clients each send: **REGISTER_VIEWER** (``RegisterViewer``)

   .. code-block:: text

     session_id = 0
     client_feature_flags = WEB_ASSEMBLY | WEB_GL

2. Each client sends: **FILE_LIST_REQUEST**

   .. code-block:: text

     directory = "$BASE"

3. Backend returns: **FILE_LIST_RESPONSE** for each client

:red-text:`Check 1:` every FILE_LIST_RESPONSE should satisfy:

   - FILE_LIST_RESPONSE.success = True

   - All 10 FILE_LIST_RESPONSE.files[] are identical across clients

   - All 10 FILE_LIST_RESPONSE.subdirectories[] are identical across clients
