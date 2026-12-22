export const IDENTITY_CIPHER_PREFIX = 'onepair-keystore:v1:'

export type IdentityStorageResult<T> = {
  value: T
  needsMigration: boolean
}

/** Decode the persisted identity. Android records are encrypted by the native Keystore bridge. */
export const decodeIdentityStorage = async <T>(
  raw: string | null,
  native: boolean,
  decrypt: (ciphertext: string) => Promise<string>
): Promise<IdentityStorageResult<T> | null> => {
  if (raw === null) return null
  if (raw.startsWith(IDENTITY_CIPHER_PREFIX)) {
    if (!native) throw new Error('This identity is protected by Android Keystore and cannot be opened here')
    const plain = await decrypt(raw.slice(IDENTITY_CIPHER_PREFIX.length))
    return {value: JSON.parse(plain) as T, needsMigration: false}
  }
  return {value: JSON.parse(raw) as T, needsMigration: native}
}

/** Android stores only authenticated ciphertext; web builds retain browser-local JSON storage. */
export const encodeIdentityStorage = async <T>(
  value: T,
  native: boolean,
  encrypt: (plain: string) => Promise<string>
) => {
  const plain = JSON.stringify(value)
  return native ? IDENTITY_CIPHER_PREFIX + await encrypt(plain) : plain
}
