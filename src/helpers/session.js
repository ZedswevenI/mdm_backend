/** False for tokens issued before the user's last password change. */
export const sessionIsCurrent = (decoded, user) => !user.passwordChangedAt || decoded.iat >= Math.floor(user.passwordChangedAt.getTime() / 1000);
