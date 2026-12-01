/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextRequest, NextResponse } from 'next/server';
import { promisify } from 'util';
import { gunzip } from 'zlib';

import { requireAdmin } from '@/lib/admin-auth';
import { configSelfCheck, setCachedConfig } from '@/lib/config';
import { SimpleCrypto } from '@/lib/crypto';
import { db } from '@/lib/db';
import { prepareStorageRestore } from '@/lib/storage-backup';

export const runtime = 'nodejs';

// 强制动态渲染，避免在构建时预生成
const gunzipAsync = promisify(gunzip);
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin(req, {
      ownerOnly: true,
      forbiddenMessage: '权限不足，只有站长可以导入数据',
    });
    if ('response' in admin) return admin.response;

    // 解析表单数据
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const password = formData.get('password') as string | null;

    if (!file) {
      return NextResponse.json({ error: '请选择备份文件' }, { status: 400 });
    }
    if (file.size > MAX_IMPORT_BYTES) {
      return NextResponse.json(
        { error: '备份文件过大（最大 50MB）' },
        { status: 400 },
      );
    }

    if (!password || typeof password !== 'string') {
      return NextResponse.json({ error: '请提供解密密码' }, { status: 400 });
    }

    // 读取文件内容
    const encryptedData = await file.text();

    // 解密与解压数据
    let decryptedData: string;
    try {
      decryptedData = SimpleCrypto.decrypt(encryptedData, password);
    } catch {
      return NextResponse.json(
        { error: '解密失败，请检查密码是否正确' },
        { status: 400 },
      );
    }

    let decompressedData: string;
    try {
      const compressedBuffer = Buffer.from(decryptedData, 'base64');
      const decompressedBuffer = await gunzipAsync(compressedBuffer, {
        maxOutputLength: MAX_IMPORT_BYTES,
      });
      decompressedData = decompressedBuffer.toString();
    } catch {
      return NextResponse.json(
        { error: '备份文件解压失败或数据损坏' },
        { status: 400 },
      );
    }

    // 解析JSON数据
    let importData: any;
    try {
      importData = JSON.parse(decompressedData);
    } catch {
      return NextResponse.json({ error: '备份文件格式错误' }, { status: 400 });
    }

    let restore;
    try {
      restore = await prepareStorageRestore(importData?.data, configSelfCheck);
    } catch {
      return NextResponse.json({ error: '备份文件格式无效' }, { status: 400 });
    }
    await db.restoreBackup(restore);
    await setCachedConfig(restore.config);

    return NextResponse.json({
      message: '数据导入成功',
      importedUsers: restore.userCount,
      timestamp: importData.timestamp,
      serverVersion:
        typeof importData.serverVersion === 'string'
          ? importData.serverVersion
          : '未知版本',
    });
  } catch (error) {
    console.error('数据导入失败:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '导入失败' },
      { status: 500 },
    );
  }
}
