import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

/**
 * 简单的对称加密工具
 *
 * 与原 crypto-js 口令模式保持字节级兼容（旧 .dat 备份可继续导入）：
 * OpenSSL "Salted__" 格式 = "Salted__" + 8 字节随机盐 + AES-256-CBC 密文，
 * 密钥与 IV 通过 EVP_BytesToKey（MD5 单轮迭代）从口令派生。
 */
const OPENSSL_SALTED_MAGIC = Buffer.from('Salted__');
const SALT_LENGTH = 8;
const KEY_LENGTH = 32;
const IV_LENGTH = 16;

function evpBytesToKey(password: string, salt: Buffer) {
  const data = Buffer.concat([Buffer.from(password, 'utf8'), salt]);
  let derived: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let prev: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  while (derived.length < KEY_LENGTH + IV_LENGTH) {
    prev = createHash('md5')
      .update(Buffer.concat([prev, data]))
      .digest();
    derived = Buffer.concat([derived, prev]);
  }
  return {
    key: derived.subarray(0, KEY_LENGTH),
    iv: derived.subarray(KEY_LENGTH, KEY_LENGTH + IV_LENGTH),
  };
}

export class SimpleCrypto {
  /**
   * 加密数据
   * @param data 要加密的数据
   * @param password 加密密码
   * @returns 加密后的字符串（OpenSSL Salted 格式的 base64）
   */
  static encrypt(data: string, password: string): string {
    try {
      const salt = randomBytes(SALT_LENGTH);
      const { key, iv } = evpBytesToKey(password, salt);
      const cipher = createCipheriv('aes-256-cbc', key, iv);
      const encrypted = Buffer.concat([
        cipher.update(data, 'utf8'),
        cipher.final(),
      ]);
      return Buffer.concat([OPENSSL_SALTED_MAGIC, salt, encrypted]).toString(
        'base64',
      );
    } catch (error) {
      throw new Error('加密失败', { cause: error });
    }
  }

  /**
   * 解密数据
   * @param encryptedData 加密的数据
   * @param password 解密密码
   * @returns 解密后的字符串
   */
  static decrypt(encryptedData: string, password: string): string {
    try {
      const raw = Buffer.from(encryptedData, 'base64');
      if (
        raw.length <= OPENSSL_SALTED_MAGIC.length + SALT_LENGTH ||
        !raw
          .subarray(0, OPENSSL_SALTED_MAGIC.length)
          .equals(OPENSSL_SALTED_MAGIC)
      ) {
        throw new Error('invalid payload');
      }

      const salt = raw.subarray(
        OPENSSL_SALTED_MAGIC.length,
        OPENSSL_SALTED_MAGIC.length + SALT_LENGTH,
      );
      const { key, iv } = evpBytesToKey(password, salt);
      const decipher = createDecipheriv('aes-256-cbc', key, iv);
      const decrypted = Buffer.concat([
        decipher.update(
          raw.subarray(OPENSSL_SALTED_MAGIC.length + SALT_LENGTH),
        ),
        decipher.final(),
      ]).toString('utf8');

      if (!decrypted) {
        throw new Error('empty plaintext');
      }

      return decrypted;
    } catch (error) {
      throw new Error('解密失败，请检查密码是否正确', { cause: error });
    }
  }

  /**
   * 验证密码是否能正确解密数据
   * @param encryptedData 加密的数据
   * @param password 密码
   * @returns 是否能正确解密
   */
  static canDecrypt(encryptedData: string, password: string): boolean {
    try {
      const decrypted = this.decrypt(encryptedData, password);
      return decrypted.length > 0;
    } catch {
      return false;
    }
  }
}
