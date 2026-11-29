# Cloudflare 大陆优选落地手册(脱敏版)

> 运维手册 / 两次实战部署验证。私有信息一律占位符——**ORIGIN_IP**=源站 IP;**主域A**=承载入口子域的主域(CF 托管);**自有域B**=另一自有域(CF 托管,可作第二入口);**辅助域C**=免费域(CF 托管,当 SaaS zone);**入口域**=待优选的 tv 子域。公共优选资源与参考链接保持真实,缺失会导致以后无法配置。

## 原理一句话

CF 是 Anycast,免费版大陆流量必然出国且默认调度常绕路。优选 = 让入口域名的公网解析指向实测最优的 CF 边缘 IP(第三方 DNS 控制),边缘按 SNI/自定义主机名回源。**唯一可行机制 = CF for SaaS 自定义主机名 + 子域 NS 委派到第三方 DNS + 分地区解析**(主 zone 内灰云 CNAME 会被拉平,橙云 A+NS 共存会因 NS 遮蔽边缘回源而 Error 1000)。

## 真实公共优选资源(勿改,配置直接抄)

- **vvhan 优选**:通配 `<任意前缀>.cname.cf.vvhan.com`(官网文案 `*.cf.cname.vvhan.com` 子域顺序写反,NXDOMAIN);API `https://api.4ce.cn/api/bestCFIP`(items[{ip,line:CT/CU/CM,latency,speed,loss}],速度≈MB/s);电信/联通/移动三线×10 节点,15 分钟轮换;电信线延迟最低但吞吐最差,视频站选节点看吞吐
- **123456.xyz 优选**:`speedtest.cf.123456.xyz`(→ `cf-cname.xingpingcn.top` → 172.64.145/147.x);工具站 `https://123456.xyz/cloudflare/#tool`
- 其他公共 CNAME 源:微测网 `https://www.wetest.vip/page/cloudflare/cname.html`、自动构建 `https://github.com/DustinWin/BestCF`
- 自测工具:`https://github.com/XIU2/CloudflareSpeedTest`(延迟+下载两轮测,结果贴自己运营商);配套 DDNS:`https://github.com/uxiaohan/CloudflareIP-dnspod-ddns`

## 参考文章(真实链接)

- **主教程(照步骤做即可)**:[linux.do/t/topic/1062697「零基础 Cloudflare 优选教程」](https://linux.do/t/topic/1062697)——双域名 SaaS + 分地区解析,核心 = 默认线路永指 SaaS 回源域、境内线路指优选
- SaaS 双域名原理:[blog.lolita.best CloudflareSaasOptimization](https://blog.lolita.best/posts/blog/CloudflareSaasOptimization)
- NodeSeek SaaS 回源优选:[nodeseek post-556066](https://www.nodeseek.com/post-556066-1)

## 架构

```
大陆用户 ─ DNSPod 境内线 ─→ 优选目标(真实域名见上)──────┐
                                                        ├→ CF 边缘(SNI=入口域,
海外用户 ─ DNSPod 默认线 ─→ SaaS zone 回源域(辅助域C子域)─┘   自定义主机名路由)
                                                        ↓
                                     fallback origin → ORIGIN_IP(源站 nginx,server_name 必须含入口域)
```

## 落地步骤(实战顺序,两次部署验证)

0. **前提**:两个自己的域名都在 CF(入口域所在 zone + SaaS zone 用辅助域C);CF 账户绑付款方式(SaaS 要求,免费额度内不扣费);DNSPod 免费版账号
1. SaaS zone 加回源 A 记录(新子域 → ORIGIN_IP,橙云)→ SSL/TLS→自定义主机名→设 fallback origin → active
2. 添加自定义主机名(入口域;证书「由 Cloudflare 提供」+「默认源服务器」)→ 记下 2 条 `_acme-challenge` DCV 值
3. DNSPod 添加入口域子域 → 弹窗要求父域加 `_dnspodcheck` TXT(值抄弹窗,写进入口域所在 zone)→ 点 TXT 校验 → 域名行「更多→开启解析」(**新子域默认暂停!**)
4. DNSPod 四件套:`@ CNAME 默认 → SaaS 回源域`(满足激活扫描器+海外用户)+ `@ CNAME 境内 → 优选目标` + `TXT _acme-challenge ×2`(抄步骤 2 的值)
5. 入口域所在 zone:2 条 NS → `f1g1ns1.dnspod.net` / `f1g1ns2.dnspod.net`
6. 等 host+ssl 双 active(geo-split 让激活扫描秒过;TLS 先生效、host 后至,中间态 TLS 有效但 HTTP 403 属正常)
7. **源站 nginx**:代理 app 的 server 块 `server_name` 必须追加入口域(两处:80 与 TLS 后端),否则未知 Host 落 default_server 被停放(301 跳第三方页);`nginx -t && nginx -s reload`
8. E2E:DoH(`https://223.5.5.5/resolve`)验证解析链 + `curl --resolve 入口域:443:优选IP https://入口域/` → 200

## 硬坑清单(全部实测)

1. **zone 内 NS 委派会遮蔽同名 A 记录的边缘回源**(Error 1000「DNS points to prohibited IP」,60 秒传播延迟实验已排除)——A+NS 组合不可行,SaaS 自定义主机名是唯一出路
2. **hostname 解析到任何 CF IP 后,TXT/HTTP 归属校验立即失效**(报 must point to the SaaS zone)——教程的地理分流让默认线永指 SaaS zone,激活秒过、零宕机
3. ssl pending_validation 期间边缘已能用有效证书服务(TLS verify=0),API 状态滞后几分钟
4. DNSPod 免费版:子域需 `_dnspodcheck` 授权;新子域默认「暂停」;TTL 下限 600(填 60 被拒);同 name+type+line 记录冲突被拒
5. 同一 SaaS zone 可挂多个自定义主机名(第二入口零成本复用 fallback origin)
6. **隐藏的重定向先查 Workers Routes**(zone 级 worker 路由是「莫名 301」的常见真凶)
7. **cookie 按 host 隔离**:多入口域名登录态不互通,各登一次
8. 主机名重建后 DCV 值会变,必须同步第三方 DNS 的 TXT
9. 优选只优化「用户→边缘」第一段,边缘→源站回源段不受控

## 本项目现状(占位符口径)

- 入口域(主域A tv 子域)与入口域(自有域B tv 子域)均已按本手册上线,优选目标分别为 vvhan 通配与 speedtest.cf.123456.xyz,SaaS zone 用辅助域C,共用同一 fallback origin
- 双入口 cookie 按 host 隔离,登录态互不相通;应用代码零硬编码入口域名,middleware 只做相对跳转
- 想摆脱公共通配依赖:cron 每 15 分钟拉 vvhan API 自更新境内线 A 记录(参考 uxiaohan/CloudflareIP-dnspod-ddns)

## 回滚手册

删入口域所在 zone 的 2 条 NS 记录 → 恢复原 A/CNAME 记录即回改造前状态;DNSPod 记录与 SaaS 配置留存不碍事。
