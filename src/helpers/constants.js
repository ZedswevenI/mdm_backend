const constants = {
  JWT_ACCESS_EXPIRY: '1d',
  JWT_REFRESH_EXPIRY: '7d',
  BCRYPT_ROUNDS: 12,
  ROLES: {
    SUPER_ADMIN: 'super_admin',
    ADMIN: 'admin',
    OPERATOR: 'operator'
  },
  // VALID_COMMANDS: [
  //   'ENABLE_WIFI',
  //   'DISABLE_WIFI',
  //   'CONNECT_WIFI',
  //   'ENABLE_MOBILE_DATA',
  //   'DISABLE_MOBILE_DATA',
  //   'ENABLE_STATUS_BAR',
  //   'DISABLE_STATUS_BAR',
  //   'LOCK_SCREEN',
  //   'SET_APP_ALLOWLIST',
  //   'CLEAR_APP_ALLOWLIST',
  //   'ENABLE_APP',
  //   'DISABLE_APP',
  //   'GET_DEVICE_INFO',
  //   'REBOOT',
  //   'BLOCK_USB_DEBUGGING',
  //   'ALLOW_USB_DEBUGGING',
  //   'BLOCK_FACTORY_RESET',
  //   'ALLOW_FACTORY_RESET',
  //   'REMOVE_MDM',
  //   'FACTORY_RESET',
  //   'HIDE_ALL_APPS',
  //   'SHOW_ALL_APPS',
  //   'SET_APP_CONFIG',
  //   'CLEAR_APP_DATA',
  //   'SET_LAUNCHER_APPS',
  //   'ENABLE_MDM_LAUNCHER',
  //   'DISABLE_MDM_LAUNCHER',
  //   'DISABLE_RECENT_APPS',
  //   'ENABLE_RECENT_APPS',
  //   'DISABLE_VOLUME_BUTTONS',
  //   'ENABLE_VOLUME_BUTTONS',
  //   'SET_VOLUME',
  //   'SET_BRIGHTNESS',
  //   'REQUEST_SCREENSHOT',
  //   'GET_LOCATION'
  // ],
  POLICY_COMMANDS: [
    'ENABLE_WIFI',
    'CONNECT_WIFI',
    'ENABLE_MOBILE_DATA',
    'DISABLE_MOBILE_DATA',
    'ENABLE_STATUS_BAR',
    'DISABLE_STATUS_BAR',
    'ENABLE_MDM_LAUNCHER',
    'DISABLE_MDM_LAUNCHER',
    'SET_LAUNCHER_APPS',
    'DISABLE_RECENT_APPS',
    'ENABLE_RECENT_APPS',
    'SET_APP_ALLOWLIST',
    'CLEAR_APP_ALLOWLIST',
    'ENABLE_APP',
    'DISABLE_APP',
    'SET_APP_CONFIG',
    'CLEAR_APP_DATA',
    'DISABLE_VOLUME_BUTTONS',
    'ENABLE_VOLUME_BUTTONS',
    'SET_VOLUME',
    'SET_BRIGHTNESS',
    'LOCK_SCREEN',
    'BLOCK_USB_DEBUGGING',
    'ALLOW_USB_DEBUGGING',
    'BLOCK_FACTORY_RESET',
    'ALLOW_FACTORY_RESET',
    'BLOCK_SAFE_BOOT',
    'ALLOW_SAFE_BOOT',
    'BLOCK_APP_STORES',
    'ALLOW_APP_STORES',
    'SET_WALLPAPER',
    'INSTALL_APP',
    'SET_SCHEDULE',
    'BLOCK_SCREEN_CAPTURE',
    'ALLOW_SCREEN_CAPTURE',
    'BLOCK_CAMERA',
    'ALLOW_CAMERA',
    'BLOCK_BLUETOOTH',
    'ALLOW_BLUETOOTH',
    'ENABLE_STUDENT_PIN',
    'DISABLE_STUDENT_PIN'
  ],
  DEVICE_ONLY_COMMANDS: ['REMOVE_MDM', 'FACTORY_RESET', 'REBOOT', 'GET_DEVICE_INFO', 'REQUEST_SCREENSHOT', 'GET_LOCATION', 'RESET_STUDENT_PIN', 'END_EXAM', 'MESSAGE'],
  // Everything else needs an administrator
  OPERATOR_COMMANDS: ['LOCK_SCREEN', 'REBOOT', 'GET_DEVICE_INFO'],
  // These erase or free a tablet, so they are only possible one tablet at a time
  NEVER_BROADCAST: ['REMOVE_MDM', 'FACTORY_RESET', 'DISABLE_MDM_LAUNCHER', 'CLEAR_APP_DATA', 'RESET_STUDENT_PIN', 'END_EXAM', 'MESSAGE'],
  // Keeps the kiosk on, empties the app list, then limits the tablet to that empty list
  HARD_LOCK_COMMANDS: ['ENABLE_MDM_LAUNCHER', 'SET_APP_ALLOWLIST', 'DISABLE_RECENT_APPS', 'DISABLE_STATUS_BAR', 'LOCK_SCREEN'].map((type) => ({
    type,
    payload: type === 'SET_APP_ALLOWLIST' ? { apps: [] } : {}
  })),
  // Settings an older dashboard does not show, so saving there must not drop them
  KEEP_ON_EDIT: ['BLOCK_SCREEN_CAPTURE', 'ALLOW_SCREEN_CAPTURE', 'BLOCK_CAMERA', 'ALLOW_CAMERA', 'BLOCK_BLUETOOTH', 'ALLOW_BLUETOOTH', 'ENABLE_STUDENT_PIN', 'DISABLE_STUDENT_PIN'],
  // What the page "Violations" lists and the dashboard counts
  VIOLATIONS: ['POLICY_VIOLATION', 'APP_BLOCKED', 'UNKNOWN_APP_INSTALL_ATTEMPT', 'MDM_TAMPER_ATTEMPT', 'ADMIN_RIGHTS_REVOKE_ATTEMPT', 'RECOVERY_CODE_REFUSED', 'STUDENT_PIN_BLOCKED', 'CALL_REJECTED'],
  // What tablets with an identity accept as a command, and for how many minutes. The rest is policy
  SIGNED_COMMANDS: { LOCK_SCREEN: 5, REBOOT: 5, GET_DEVICE_INFO: 60, GET_LOCATION: 60, REQUEST_SCREENSHOT: 1, CLEAR_APP_DATA: 60, RESET_STUDENT_PIN: 60, END_EXAM: 60, MESSAGE: 120, REMOVE_MDM: 1440, FACTORY_RESET: 1440 },
  // Found in older policies. DISABLE_WIFI can cut a tablet off for good; the tablet ignores the others
  NOT_SENT: ['SET_WEBSITES', 'SET_SCHEDULE', 'BLOCK_SCREEN_CAPTURE', 'ALLOW_SCREEN_CAPTURE', 'BLOCK_CAMERA', 'ALLOW_CAMERA', 'BLOCK_BLUETOOTH', 'ALLOW_BLUETOOTH', 'ENABLE_STUDENT_PIN', 'DISABLE_STUDENT_PIN', 'DISABLE_WIFI', 'HIDE_ALL_APPS', 'SHOW_ALL_APPS', 'SET_LAUNCHER_APPS'],
  // Android does not let an MDM app change this, so failing does not count against a policy
  MAY_FAIL: ['ENABLE_MOBILE_DATA', 'DISABLE_MOBILE_DATA'],
  // Would surprise people if delivered days later, so offline tablets miss them
  NOT_QUEUED: ['LOCK_SCREEN', 'REBOOT', 'GET_LOCATION', 'GET_DEVICE_INFO', 'REQUEST_SCREENSHOT'],
  // Queued commands that cannot undo a hard lock
  SAFE_WHILE_LOCKED: ['SET_APP_CONFIG', 'INSTALL_APP', 'LOCK_SCREEN', 'REBOOT', 'GET_DEVICE_INFO', 'GET_LOCATION', 'FACTORY_RESET'],
  get VALID_COMMANDS() {
    return [...this.POLICY_COMMANDS, ...this.DEVICE_ONLY_COMMANDS];
  },
  COMMAND_STATUS: {
    SENT: 'SENT',
    SUCCESS: 'SUCCESS',
    FAILURE: 'FAILURE',
    DEVICE_OFFLINE: 'DEVICE_OFFLINE'
  },
  HTTP: {
    OK: 200,
    CREATED: 201,
    BAD_REQUEST: 400,
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    UNPROCESSABLE_ENTITY: 422,
    INTERNAL_SERVER_ERROR: 500,
    SERVICE_UNAVAILABLE: 503,
    REQUEST_TIMEOUT: 408
  },
  MESSAGES: {
    UNAUTHORIZED: 'Unauthorized — invalid or missing token',
    FORBIDDEN: 'Forbidden — insufficient permissions',
    NOT_FOUND: 'Resource not found',
    VALIDATION_ERROR: 'Validation error',
    INTERNAL_ERROR: 'Internal server error',
    DEVICE_OFFLINE: 'Device is offline — command logged but not delivered',
    INVALID_COMMAND: 'Invalid command type',
    LOGIN_SUCCESS: 'Login successful',
    LOGOUT_SUCCESS: 'Logged out successfully',
    TOKEN_REFRESHED: 'Token refreshed successfully',
    POLICY_COMMAND_NOT_ALLOWED: 'This command can only be sent directly to a device, not added to a policy'
  }
};

export default constants;
