<?php

// php -S router of the snapshot instance: files below public/ are served as they are, everything else
// goes through public/index.php, which handles frontend and backend (/typo3) requests in Composer mode.
$path = urldecode((string)parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));
if ($path !== '/' && is_file($_SERVER['DOCUMENT_ROOT'] . $path)) {
    return false;
}
$_SERVER['SCRIPT_NAME'] = '/index.php';
$_SERVER['SCRIPT_FILENAME'] = $_SERVER['DOCUMENT_ROOT'] . '/index.php';
require $_SERVER['SCRIPT_FILENAME'];
