import fs from 'fs';
import path from 'path';

import type { AdminConfig } from './admin.types';
import { db } from './db';

const SOURCE_BACKUP_DIR = path.resolve(
  process.cwd(),
  '.data',
  'source-backups',
);

export function resolveSafeBackupPath(backupFile: string): string {
  const safeName = path.basename(backupFile.trim());
  if (!safeName || !/^[a-zA-Z0-9._-]+\.json$/.test(safeName)) {
    throw new Error('非法的备份文件名');
  }

  const candidateInDir = path.resolve(SOURCE_BACKUP_DIR, safeName);
  if (
    candidateInDir.startsWith(`${SOURCE_BACKUP_DIR}${path.sep}`) &&
    fs.existsSync(candidateInDir)
  ) {
    return candidateInDir;
  }

  const cwdRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd());
  const legacyInCwd = path.resolve(/*turbopackIgnore: true*/ cwdRoot, safeName);
  if (
    legacyInCwd.startsWith(`${cwdRoot}${path.sep}`) &&
    fs.existsSync(legacyInCwd)
  ) {
    return legacyInCwd;
  }

  throw new Error(`备份文件不存在: ${safeName}`);
}

export async function runDeleteAllVideoSources(deps: {
  getFreshConfig: () => Promise<AdminConfig>;
  mutateConfig: (
    mutator: (config: AdminConfig) => void | Promise<void>,
  ) => Promise<AdminConfig>;
}): Promise<{
  deletedCount: number;
  backupFile: string;
}> {
  const latest = await deps.getFreshConfig();
  const initialSources = [...(latest.SourceConfig || [])];

  if (initialSources.length === 0) {
    return { deletedCount: 0, backupFile: '' };
  }

  let deletedSources: AdminConfig['SourceConfig'] = [];
  await deps.mutateConfig((config) => {
    deletedSources = [...(config.SourceConfig || [])];
    config.SourceConfig = [];
  });

  if (deletedSources.length === 0) {
    return { deletedCount: 0, backupFile: '' };
  }

  await fs.promises.mkdir(SOURCE_BACKUP_DIR, { recursive: true });
  const backupFile = `sources-backup-${Date.now()}.json`;
  const backupPath = path.join(SOURCE_BACKUP_DIR, backupFile);

  await fs.promises.writeFile(
    backupPath,
    JSON.stringify(deletedSources, null, 2),
    'utf-8',
  );

  await db.deleteCache?.('guest-home-rows').catch(() => undefined);

  return {
    deletedCount: deletedSources.length,
    backupFile,
  };
}

export async function runRestoreVideoSources(
  backupFile: string,
  deps: {
    mutateConfig: (
      mutator: (config: AdminConfig) => void | Promise<void>,
    ) => Promise<AdminConfig>;
    selfCheck: (config: AdminConfig) => Promise<AdminConfig>;
  },
): Promise<{ restoredCount: number }> {
  const safePath = resolveSafeBackupPath(backupFile);
  const rawContent = await fs.promises.readFile(
    /*turbopackIgnore: true*/ safePath,
    'utf-8',
  );
  const backupData = JSON.parse(rawContent);

  if (!Array.isArray(backupData)) {
    throw new Error('备份文件格式错误: 不是一个有效的数组');
  }

  const validSources = backupData.filter(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof item.key === 'string' &&
      typeof item.name === 'string' &&
      typeof item.api === 'string',
  );

  let restoredCount = 0;
  await deps.mutateConfig(async (config) => {
    restoredCount = 0;
    const existingKeys = new Set((config.SourceConfig || []).map((s) => s.key));
    const merged = [...(config.SourceConfig || [])];
    for (const item of validSources) {
      if (!existingKeys.has(item.key)) {
        merged.push(item);
        existingKeys.add(item.key);
        restoredCount++;
      }
    }
    config.SourceConfig = merged;
    const checked = await deps.selfCheck(config);
    Object.assign(config, checked);
  });

  return { restoredCount };
}
