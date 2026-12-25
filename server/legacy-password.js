const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export async function verifyLegacyBcrypt(password, encodedHash, queryFn) {
  if (typeof password !== 'string' || typeof encodedHash !== 'string' || !BCRYPT_HASH.test(encodedHash)) {
    return false;
  }
  if (typeof queryFn !== 'function') throw new TypeError('A database query function is required.');

  // PHP's PASSWORD_DEFAULT bcrypt hashes use $2y$. PostgreSQL pgcrypto's
  // Blowfish verifier uses $2a$; the prefixes share the same hash format.
  // The hash and password are bound parameters and are never interpolated.
  const result = await queryFn(
    `SELECT extensions.crypt($1, regexp_replace($2, '^\\$2[aby]\\$', '$2a$')) =
            regexp_replace($2, '^\\$2[aby]\\$', '$2a$') AS valid`,
    [password, encodedHash],
  );
  return result.rows[0]?.valid === true;
}
