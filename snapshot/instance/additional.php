<?php

// Throwaway instance on 127.0.0.1 with a random port, never reachable from outside.
$GLOBALS['TYPO3_CONF_VARS']['SYS']['trustedHostsPattern'] = '127\.0\.0\.1:[0-9]+';
