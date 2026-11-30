import { createDsmlStreamFilter, extractDsmlToolCalls } from './dsml';

describe('DeepSeek DSML tool call fallback parser', () => {
  it('extracts tool calls with typed parameters and strips DSML blocks from text', () => {
    const raw = `找到相关页面了，我再针对口碑和幕后细节搜一次。

<｜DSML｜ calls>
<｜DSML｜ invoke name="web_search">
<｜DSML｜ parameter name="limit" string="false">8</｜DSML｜ parameter>
<｜DSML｜ parameter name="query" string="true">两京十五日 豆瓣 评分 短评 口碑 2026 张黎 成毅</｜DSML｜ parameter>
</｜DSML｜ invoke>
<｜DSML｜ invoke name="web_search">
<｜DSML｜ parameter name="limit" string="false">8</｜DSML｜ parameter>
<｜DSML｜ parameter name="query" string="true">两京十五日 幕后 花絮 拍摄 特辑 制作 运河 实景</｜DSML｜ parameter>
</｜DSML｜ invoke>
</｜DSML｜ calls>`;

    const result = extractDsmlToolCalls(raw);
    expect(result.cleanedContent).toBe(
      '找到相关页面了，我再针对口碑和幕后细节搜一次。',
    );
    expect(result.toolCalls).toHaveLength(2);
    expect(result.toolCalls[0].function.name).toBe('web_search');
    expect(JSON.parse(result.toolCalls[0].function.arguments)).toEqual({
      limit: 8,
      query: '两京十五日 豆瓣 评分 短评 口碑 2026 张黎 成毅',
    });
    expect(JSON.parse(result.toolCalls[1].function.arguments)).toEqual({
      limit: 8,
      query: '两京十五日 幕后 花絮 拍摄 特辑 制作 运河 实景',
    });
  });

  it('supports ASCII pipe function_calls variant and boolean/json parameters', () => {
    const raw = `<|DSML|function_calls><|DSML|invoke name="get_playback_info"><|DSML|parameter name="fetchDoubanDetailsIfMissing" string="false">true</|DSML|parameter></|DSML|invoke></|DSML|function_calls>`;
    const result = extractDsmlToolCalls(raw);
    expect(result.cleanedContent).toBeNull();
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].function.name).toBe('get_playback_info');
    expect(JSON.parse(result.toolCalls[0].function.arguments)).toEqual({
      fetchDoubanDetailsIfMissing: true,
    });
  });

  it('suppresses DSML markup across split streaming chunks without leaking tags', () => {
    const filter = createDsmlStreamFilter();
    const chunks = [
      '我来查一下',
      '。<',
      '｜DS',
      'ML｜ calls>\n<｜DSML｜ invoke name="web_search">',
      '</｜DSML｜ calls>',
    ];
    let emitted = '';
    for (const chunk of chunks) {
      emitted += filter.push(chunk);
    }
    emitted += filter.flush();
    expect(emitted).toBe('我来查一下。');
  });
});
