type M3u8Section = {
  leadingDiscontinuity: string | null;
  lines: string[];
};

type M3u8SectionStats = {
  totalDuration: number;
  maxSegmentDuration: number;
  segmentCount: number;
  segmentDurations: number[];
  adUriCount: number;
  /** 与全站主体路径指纹不一致的分片数（伪装目录的广告分片） */
  foreignUriCount: number;
  hasExplicitAdMarker: boolean;
};

type ManifestAdContext = {
  baselineDirectoryKey: string | null;
  repeatedDurationFingerprints: Set<string>;
  baselineFrameRateGrids: number[];
};

const AD_URI_PATTERN =
  /(^|[/?&#._=-])(ad|ads|adjump|advert|advertise|advertisement|commercial|preroll|pre-roll|midroll|mid-roll|postroll|post-roll|sponsor|vast|vmap)([/?&#._=-]|$)/i;

const MAX_SHORT_ISLAND_DURATION_SEC = 45;
const MAX_SHORT_ISLAND_SEGMENTS = 24;
const MAX_SHORT_ISLAND_SEGMENT_DURATION_SEC = 15;

const STANDARD_VIDEO_FRAME_RATES = [
  24,
  25,
  30,
  24000 / 1001,
  30000 / 1001,
  50,
  60,
  60000 / 1001,
] as const;

const FRAME_RATE_FIT_TOLERANCE_FRAMES = 0.035;
const MIN_CADENCE_BASELINE_SEGMENTS = 20;
const MIN_CADENCE_BASELINE_FRACTIONAL_SEGMENTS = 10;
const MIN_CADENCE_BASELINE_FIT_RATIO = 0.95;
const MIN_FOREIGN_CADENCE_OFF_GRID_RATIO = 0.5;
const MIN_FOREIGN_CADENCE_ALT_FIT_RATIO = 0.75;

const DATERANGE_AD_ATTR_RE =
  /\b(?:CLASS|ID|X-[A-Z0-9-]+)=(?:"([^"]*)"|'([^']*)')/gi;
const DATERANGE_AD_KEYWORDS = [
  'AD',
  'COMMERCIAL',
  'SCTE',
  'CUE',
  'VAST',
  'VMAP',
] as const;

function splitM3u8ByDiscontinuity(lines: string[]): M3u8Section[] {
  const sections: M3u8Section[] = [
    {
      leadingDiscontinuity: null,
      lines: [],
    },
  ];

  lines.forEach((line) => {
    if (line.trim().toUpperCase() === '#EXT-X-DISCONTINUITY') {
      sections.push({
        leadingDiscontinuity: line,
        lines: [],
      });
      return;
    }

    sections[sections.length - 1].lines.push(line);
  });

  return sections;
}

function isExplicitAdMarker(line: string): boolean {
  const upper = line.toUpperCase();

  if (
    upper.includes('#EXT-X-CUE-OUT') ||
    upper.includes('#EXT-X-SPLICEPOINT-SCTE35') ||
    upper.includes('#EXT-OATCLS-SCTE35') ||
    upper.includes('SCTE35-OUT') ||
    upper.includes('SCTE35-CMD')
  ) {
    return true;
  }

  if (!upper.startsWith('#EXT-X-DATERANGE')) {
    return false;
  }

  DATERANGE_AD_ATTR_RE.lastIndex = 0;
  for (
    let match = DATERANGE_AD_ATTR_RE.exec(line);
    match !== null;
    match = DATERANGE_AD_ATTR_RE.exec(line)
  ) {
    const attrValue = (match[1] ?? match[2] ?? '').toUpperCase();
    if (
      attrValue &&
      DATERANGE_AD_KEYWORDS.some((keyword) => attrValue.includes(keyword))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 提取分片 URL 的目录指纹（去掉文件名的完整目录前缀）。
 */
function getSegmentDirectoryKey(line: string, baseUrl?: string): string | null {
  const withoutQuery = line.split(/[?#]/)[0];
  let candidate = withoutQuery;
  if (baseUrl) {
    try {
      candidate = new URL(withoutQuery, baseUrl).href;
    } catch {
      // baseUrl 非法时退回原始行提取
    }
  }
  const slashIndex = candidate.lastIndexOf('/');
  if (slashIndex < 0 || slashIndex === 0) return null;
  return candidate.slice(0, slashIndex + 1);
}

/**
 * 统计全 manifest 分片目录指纹的多数派（正片主体路径）。
 */
function getMajorityDirectoryKey(
  sections: M3u8Section[],
  baseUrl?: string,
): string | null {
  const counts = new Map<string, number>();
  sections.forEach((section) => {
    const isMarkedAdSection = section.lines.some((line) =>
      isExplicitAdMarker(line.trim()),
    );
    if (isMarkedAdSection) return;
    section.lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const key = getSegmentDirectoryKey(trimmed, baseUrl);
      if (!key) return;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  });

  let majority: string | null = null;
  let majorityCount = 0;
  counts.forEach((count, key) => {
    if (count > majorityCount) {
      majority = key;
      majorityCount = count;
    }
  });
  return majority;
}

function getM3u8SectionStats(
  lines: string[],
  baselineDirectoryKey: string | null,
  baseUrl?: string,
): M3u8SectionStats {
  let pendingDuration: number | null = null;
  let totalDuration = 0;
  let maxSegmentDuration = 0;
  let segmentCount = 0;
  const segmentDurations: number[] = [];
  let adUriCount = 0;
  let foreignUriCount = 0;
  let hasExplicitAdMarker = false;

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    if (isExplicitAdMarker(trimmed)) {
      hasExplicitAdMarker = true;
    }

    const extInfMatch = trimmed.match(/^#EXTINF:([\d.]+)/i);
    if (extInfMatch) {
      const duration = Number(extInfMatch[1]);
      pendingDuration = Number.isFinite(duration) ? duration : null;
      return;
    }

    if (trimmed.startsWith('#')) return;

    segmentCount += 1;
    if (AD_URI_PATTERN.test(trimmed)) {
      adUriCount += 1;
    }
    if (
      baselineDirectoryKey !== null &&
      (getSegmentDirectoryKey(trimmed, baseUrl) ?? baselineDirectoryKey) !==
        baselineDirectoryKey
    ) {
      foreignUriCount += 1;
    }

    const segmentDuration = pendingDuration ?? 0;
    segmentDurations.push(segmentDuration);
    totalDuration += segmentDuration;
    maxSegmentDuration = Math.max(maxSegmentDuration, segmentDuration);
    pendingDuration = null;
  });

  return {
    totalDuration,
    maxSegmentDuration,
    segmentCount,
    segmentDurations,
    adUriCount,
    foreignUriCount,
    hasExplicitAdMarker,
  };
}

function isShortDiscontinuityIsland(
  section: M3u8Section,
  stats: M3u8SectionStats,
): boolean {
  return (
    section.leadingDiscontinuity !== null &&
    stats.totalDuration > 0 &&
    stats.totalDuration <= MAX_SHORT_ISLAND_DURATION_SEC &&
    stats.segmentCount <= MAX_SHORT_ISLAND_SEGMENTS &&
    stats.maxSegmentDuration <= MAX_SHORT_ISLAND_SEGMENT_DURATION_SEC
  );
}

/**
 * 为短广告岛提取毫秒级分片时长序列指纹。
 */
function getDurationFingerprint(durations: number[]): string | null {
  if (durations.length < 2) return null;

  const msValues: number[] = [];
  const distinctMs = new Set<number>();
  let hasFractionalDuration = false;

  for (const duration of durations) {
    if (!Number.isFinite(duration) || duration <= 0) return null;
    const ms = Math.round(duration * 1000);
    msValues.push(ms);
    distinctMs.add(ms);
    if (Math.abs(duration - Math.round(duration)) >= 0.01) {
      hasFractionalDuration = true;
    }
  }

  if (distinctMs.size < 2 || !hasFractionalDuration) {
    return null;
  }

  return msValues.join(',');
}

function getRepeatedShortIslandDurationFingerprints(
  sections: M3u8Section[],
  statsList: M3u8SectionStats[],
): Set<string> {
  const counts = new Map<string, number>();
  const segmentSums = new Map<string, number>();
  let totalNonMarkedSegments = 0;

  sections.forEach((section, index) => {
    const stats = statsList[index];
    if (stats.hasExplicitAdMarker || stats.segmentCount === 0) return;
    totalNonMarkedSegments += stats.segmentCount;

    if (!isShortDiscontinuityIsland(section, stats)) return;
    const fingerprint = getDurationFingerprint(stats.segmentDurations);
    if (!fingerprint) return;
    counts.set(fingerprint, (counts.get(fingerprint) ?? 0) + 1);
    segmentSums.set(
      fingerprint,
      (segmentSums.get(fingerprint) ?? 0) + stats.segmentCount,
    );
  });

  const repeated = new Set<string>();
  counts.forEach((count, fingerprint) => {
    if (count < 2) return;
    const segTotal = segmentSums.get(fingerprint) ?? 0;
    if (segTotal * 2 < totalNonMarkedSegments) {
      repeated.add(fingerprint);
    }
  });
  return repeated;
}

function fitsFrameRateGrid(duration: number, fps: number): boolean {
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const frames = duration * fps;
  return (
    Math.abs(frames - Math.round(frames)) <= FRAME_RATE_FIT_TOLERANCE_FRAMES
  );
}

/**
 * 识别正片主体分片严格遵循的标准视频帧率网格。
 */
function getBaselineFrameRateGrids(
  sections: M3u8Section[],
  statsList: M3u8SectionStats[],
): number[] {
  const baselineDurations: number[] = [];
  let fractionalCount = 0;

  sections.forEach((section, index) => {
    const stats = statsList[index];
    if (stats.hasExplicitAdMarker || stats.segmentCount === 0) return;
    if (isShortDiscontinuityIsland(section, stats)) return;

    stats.segmentDurations.forEach((duration) => {
      if (!Number.isFinite(duration) || duration <= 0) return;
      baselineDurations.push(duration);
      if (Math.abs(duration - Math.round(duration)) >= 0.01) {
        fractionalCount += 1;
      }
    });
  });

  if (
    baselineDurations.length < MIN_CADENCE_BASELINE_SEGMENTS ||
    fractionalCount < MIN_CADENCE_BASELINE_FRACTIONAL_SEGMENTS
  ) {
    return [];
  }

  const matchingRates = STANDARD_VIDEO_FRAME_RATES.filter((fps) => {
    let fits = 0;
    for (const duration of baselineDurations) {
      if (fitsFrameRateGrid(duration, fps)) {
        fits += 1;
      }
    }
    return fits / baselineDurations.length >= MIN_CADENCE_BASELINE_FIT_RATIO;
  });

  if (
    matchingRates.length === 0 ||
    matchingRates.length === STANDARD_VIDEO_FRAME_RATES.length
  ) {
    return [];
  }

  return matchingRates;
}

function hasForeignFrameRateCadence(
  durations: number[],
  baselineGrids: number[],
): boolean {
  if (baselineGrids.length === 0 || durations.length < 2) {
    return false;
  }

  for (const baseFps of baselineGrids) {
    let offGridCount = 0;
    for (const duration of durations) {
      if (!fitsFrameRateGrid(duration, baseFps)) {
        offGridCount += 1;
      }
    }
    if (
      offGridCount < 2 ||
      offGridCount / durations.length < MIN_FOREIGN_CADENCE_OFF_GRID_RATIO
    ) {
      return false;
    }
  }

  const baselineSet = new Set(baselineGrids);
  return STANDARD_VIDEO_FRAME_RATES.some((candidateFps) => {
    if (baselineSet.has(candidateFps)) return false;
    let fits = 0;
    for (const duration of durations) {
      if (fitsFrameRateGrid(duration, candidateFps)) {
        fits += 1;
      }
    }
    return fits / durations.length >= MIN_FOREIGN_CADENCE_ALT_FIT_RATIO;
  });
}

function shouldDropM3u8Section(
  section: M3u8Section,
  stats: M3u8SectionStats,
  context: ManifestAdContext,
): boolean {
  if (stats.segmentCount === 0) return false;

  if (stats.hasExplicitAdMarker) {
    return true;
  }

  if (!isShortDiscontinuityIsland(section, stats)) {
    return false;
  }

  const hasMostlyAdUris =
    stats.adUriCount > 0 && stats.adUriCount / stats.segmentCount >= 0.5;
  const hasMostlyForeignUris =
    context.baselineDirectoryKey !== null &&
    stats.foreignUriCount / stats.segmentCount >= 0.5;
  const fingerprint = getDurationFingerprint(stats.segmentDurations);
  const hasRepeatedDurationFingerprint =
    fingerprint !== null &&
    context.repeatedDurationFingerprints.has(fingerprint);
  const hasForeignCadence = hasForeignFrameRateCadence(
    stats.segmentDurations,
    context.baselineFrameRateGrids,
  );

  return (
    hasMostlyAdUris ||
    hasMostlyForeignUris ||
    hasRepeatedDurationFingerprint ||
    hasForeignCadence
  );
}

/**
 * 内置启发式 M3U8 广告过滤（显式标记 / 关键词 / 异目录指纹 / 重复短岛时长指纹 / 异帧率步进）。
 */
export function filterAdsFromM3U8Default(
  m3u8Content: string,
  baseUrl?: string,
): string {
  if (!m3u8Content) return '';

  const hadTrailingNewline = m3u8Content.endsWith('\n');
  const lines = m3u8Content.split('\n');
  const sections = splitM3u8ByDiscontinuity(lines);
  const baselineDirectoryKey = getMajorityDirectoryKey(sections, baseUrl);
  const statsList = sections.map((section) =>
    getM3u8SectionStats(section.lines, baselineDirectoryKey, baseUrl),
  );
  const context: ManifestAdContext = {
    baselineDirectoryKey,
    repeatedDurationFingerprints: getRepeatedShortIslandDurationFingerprints(
      sections,
      statsList,
    ),
    baselineFrameRateGrids: getBaselineFrameRateGrids(sections, statsList),
  };
  let droppedAnySection = false;
  let droppedEndlistLine: string | null = null;

  const filteredLines: string[] = [];
  sections.forEach((section, index) => {
    if (shouldDropM3u8Section(section, statsList[index], context)) {
      droppedAnySection = true;
      const endlistLine = section.lines.find(
        (line) => line.trim().toUpperCase() === '#EXT-X-ENDLIST',
      );
      if (endlistLine) {
        droppedEndlistLine = endlistLine;
      }
      return;
    }

    if (section.leadingDiscontinuity !== null) {
      filteredLines.push(section.leadingDiscontinuity);
    }
    filteredLines.push(...section.lines);
  });

  if (!droppedAnySection) {
    return m3u8Content;
  }

  if (
    droppedEndlistLine &&
    !filteredLines.some(
      (line) => line.trim().toUpperCase() === '#EXT-X-ENDLIST',
    )
  ) {
    filteredLines.push(droppedEndlistLine);
  }

  const filteredContent = filteredLines.join('\n');
  return hadTrailingNewline && !filteredContent.endsWith('\n')
    ? `${filteredContent}\n`
    : filteredContent;
}
