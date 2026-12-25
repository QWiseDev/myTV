export interface LiveDataSource {
  name: string;
  key: string;
  url: string;
  ua?: string;
  epg?: string;
  direct?: boolean;
  channelNumber?: number;
  disabled?: boolean;
  from: 'config' | 'custom';
}

export const EMPTY_LIVE_SOURCE: LiveDataSource = {
  name: '',
  key: '',
  url: '',
  ua: '',
  epg: '',
  direct: false,
  disabled: false,
  from: 'custom',
};

export function trimLiveSourceFields(src: LiveDataSource) {
  return {
    name: src.name.trim(),
    key: src.key.trim(),
    url: src.url.trim(),
    ua: (src.ua ?? '').trim(),
    epg: (src.epg ?? '').trim(),
    direct: Boolean(src.direct),
  };
}
