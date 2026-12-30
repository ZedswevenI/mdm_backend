/** False for tokens issued before the user's last password change, or before login codes were switched on. */
export const sessionIsCurrent = (decoded, user) => [user.passwordChangedAt, user.mfaEnabledAt].every((at) => !at || decoded.iat >= Math.floor(at.getTime() / 1000));
