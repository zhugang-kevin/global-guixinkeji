// ============================================================
// platform-service-catalog.js — 平台级第三方服务公开资料与业务目录
// ------------------------------------------------------------
// 来源均为公开官方页面（核对日期 2026-12-20）：
//   · PingPong Checkout 官方文档（终端云 MIS、SFTP 对账服务、在线支付概览）
//   · PingPong 官方网站产品页
//   · 中国国际贸易单一窗口官网及公开办事指南
//   · 海关总署公开公告（2018 年第 194 号、2018 年第 113 号、2024 年第 167 号等）
// 这里只放公开可核对的业务事实与入口，不包含任何凭据或密钥。
// ============================================================
'use strict';

const rolePolicy = require('./platform-role-policy');
const UPDATED_AT = '2026-12-20';

const PINGPONG = {
  name: 'PingPong',
  updatedAt: UPDATED_AT,
  website: 'https://www.pingpongx.com/zh/sales/flowmore',
  summary: 'PingPong 官方公开产品覆盖跨境收款、B2B 收付款、PingPong Checkout 全球收单、供应链融资、汇率管理、VAT 服务等；Checkout 官方文档列出在线收银台、内嵌组件、单页收银台、组件化收银台、手机原生组件、直连支付、支付链、订阅、预授权/请款/撤销、退款、争议、Marketplaces、云 MIS 终端、GMC 串口终端与 SFTP 对账服务。本系统当前已接入云 MIS 终端收款、开放平台授权验证与表格导入对账。',
  services: [
    {
      id: 'instore', name: '云 MIS 终端收款', state: 'implemented', stateLabel: '已接入',
      desc: '线下刷卡、扫码终端收款、交易查询、退款、退款查询、订单取消与支付结果通知；每个商家使用自己的终端商户凭证。'
    },
    {
      id: 'open-auth', name: '开放平台授权验证', state: 'implemented', stateLabel: '已接入授权验证',
      desc: '用商家自己的开放平台应用编号与应用密钥向 PingPong 官方验证授权；交易明细、余额等签约服务需取得官方正式说明后再接入。'
    },
    {
      id: 'sftp-recon', name: 'SFTP 对账服务', state: 'application_required', stateLabel: '官方提供 · 需申请开通',
      desc: '官方通过 SFTP 安全文件服务下发压缩对账文件；需向 PingPong 申请开通并提交服务器 IP、RSA 公钥与 ClientId。平台已接入自动拉取与 zip/xlsx 解析程序，完成官方开通并配置 SFTP 账号与私钥后即可使用；未配置时继续使用表格导入兜底。'
    },
    {
      id: 'online-checkout', name: '在线收款（PingPong Checkout）', state: 'not_integrated', stateLabel: '官方提供 · 本系统未接入',
      desc: '官方支持跳转收银台、内嵌组件、单页收银台、组件化收银台、手机原生组件、直连卡片/本地支付、支付链以及建站平台/插件等接入方式。'
    },
    {
      id: 'online-post', name: '在线支付后处理与订阅', state: 'not_integrated', stateLabel: '官方提供 · 本系统未接入',
      desc: '官方文档包含预授权请款、预授权撤销、退款、周期订阅、支付信息保存、争议与平台分账（Marketplaces）等能力。'
    },
    {
      id: 'gmc', name: 'GMC 串口终端服务', state: 'not_integrated', stateLabel: '官方提供 · 本系统未接入',
      desc: '官方终端文档列有 GMC 串口心跳、支付、交易查询、退款、退款查询、取消、重打与结算服务；本系统目前只接入云 MIS。'
    }
  ],
  officialLinks: [
    { label: 'PingPong 官方网站产品页', url: 'https://www.pingpongx.com/zh/sales/flowmore' },
    { label: 'PingPong Checkout 在线支付概览', url: 'https://acquirer-api-docs-v4-en.pingpongx.com/notes/zh/integrate/overview/' },
    { label: '终端收款云 MIS 文档', url: 'https://acquirer-api-docs-v4-en.pingpongx.com/notes/zh/api/services/InPersonPayments/unifiedPay/' },
    { label: 'SFTP 对账服务申请指南', url: 'https://acquirer-api-docs-v4-en.pingpongx.com/notes/zh/reconciliation/transactionStatementDownload/' },
    { label: '对账周期和对账单', url: 'https://acquirer-api-docs-v4-en.pingpongx.com/notes/zh/reconciliation/settlementCycle/' },
    { label: 'SFTP 对账文件路径规则', url: 'https://acquirer-api-docs-v4-en.pingpongx.com/notes/zh/reconciliation/settlementFilePath/' },
    { label: '对账单工作表说明', url: 'https://acquirer-api-docs-v4-en.pingpongx.com/notes/zh/reconciliation/settlementFileSheet/' }
  ],
  reconciliation: {
    title: 'PingPongCheckout SFTP 对账服务',
    applyTo: 'acq-tech-mc@pingpongx.com',
    applyCc: 'acq-ts@pingpongx.com',
    applyNote: '官方文档要求将申请材料通过邮件发送至 acq-tech-mc@pingpongx.com 并抄送 acq-ts@pingpongx.com。',
    materials: [
      '商户服务器 IP：加入 PingPong 白名单，未加入白名单的 IP 不可访问 SFTP 服务',
      '商户 RSA 公钥：PingPong 加入 SFTP 服务后，商户用对应私钥访问',
      '商户 ClientId：加入 SFTP 对账单生成服务，用于生成对账数据'
    ],
    sftp: { test: 'test-ppsftp.pingpongx.com:22222', production: 'ppsftp.pingpongx.com:22222' },
    pathRule: '登录后通常进入 clientId/登录名 对应目录（例如 2023052907161543393/worldready）；日账单目录为 YYYYMMDD，周账单目录为 YYYYMMDD-YYYYMMDD，月账单目录为 YYYYMM，目录内为 zip 压缩对账文件。商户登录后可能只看到自己的登录名目录及下级目录，以实际可见目录为准。',
    cycles: [
      { type: 'CYCLE (D+N) 日账单', when: '每日', range: '[T, T+1)', note: 'T 日交易在 T+N 日结算，需等待对账；具体结算周期以合同为准' },
      { type: 'WEEKLY 周账单', when: '每周指定日+1', range: '[T-7, T)', note: '本周指定日结算前 7 天的订单，T 为当前日期' },
      { type: 'MONTHLY 月账单', when: '每月指定日+1', range: '[上月指定日, 本月指定日)', note: '本月指定日结算前一个月的订单' }
    ],
    cyclesNote: '官方文档注明以上时间均为 UTC+0；数据区间内没有已结算交易时，账单文件不会生成。',
    sheets: [
      'Settlement Report：结算报告，总览当前账期数据',
      'Purchase：已交易结算流水数据和交易费用数据',
      'Refund：退款和退款费用流水数据',
      'Chargeback：拒付费用数据',
      'Reserve：循环保证金',
      'Deposit：固定保证金',
      'Withdrawal：提现明细',
      'Other Fee：其他费用',
      'Adjustment：调账明细'
    ],
    fieldNote: '官方对账单模板示例中的退款流水列包括退款时间、店铺号、网站地址、退款流水号、网站退款订单号、退款币种、退款金额、结算时间、结算币种、结算金额、退款手续费、循环保证金退回、结算净额、交易流水号、网站订单号、收单行流水号、分账金额等；具体列以官方模板与合同约定为准。',
    boundary: '官方对账服务通过 SFTP 提供 zip 文件，不是公开下载地址。完成申请并取得 SFTP 账号/私钥后，系统自动拉取并解析 zip/xlsx；未配置时不会伪造下载结果，请继续使用表格导入对账。'
  }
};

const SINGLE_WINDOW = {
  name: '中国国际贸易单一窗口',
  updatedAt: UPDATED_AT,
  website: 'https://www.singlewindow.cn',
  summary: '中国国际贸易单一窗口统一门户由国家口岸管理办公室主办、中国电子口岸数据中心运行维护，提供货物申报、舱单申报、运输工具申报、许可证件、原产地证书、企业资质、税费办理、出口退税、跨境电商、加工贸易、检验检疫、物品通关、口岸物流、公共查询、金融服务等一站式口岸政务服务。',
  categories: [
    '货物申报', '舱单申报', '运输工具', '企业资质', '监管证件', '原产地证', '税费办理',
    '出口退税', '跨境电商', '加工贸易', '加贸保税', '检验检疫', '物品通关', '口岸物流',
    '公共查询', '查询统计', '金融服务', '出口信用保险', '服务贸易', '营商环境', '综合服务'
  ],
  scopeNote: '以上为主要公开服务类别；各地单一窗口和地方特色应用会有所差异，以官方门户与所在地电子口岸公布为准。',
  export9610: {
    title: '跨境电商零售出口 9610：清单核放、汇总申报 / 汇总统计',
    platformRole: rolePolicy.ROLE,
    platformBoundary: rolePolicy.BOUNDARY,
    roleUpdatedAt: rolePolicy.ROLE_UPDATED_AT,
    fulfillmentPaths: rolePolicy.FULFILLMENT_PATHS,
    qualificationScopeNote: '以下资质与备案由实际履约/申报主体按其角色办理；平台自身定位为第三方平台/技术服务商，不办理也不冒用报关企业、进出口货物收发货人或跨境电商平台企业身份。',
    qualificationSteps: [
      '平台自身不拥有货物、不签贸易合同，不注册为进出口货物收发货人、报关企业或跨境电商交易平台，也不以平台名义作为 9610 申报主体。',
      '物流公司直发路径：由商家委托具备相应资质的物流/货代公司（或其报关代理/报关行）承运并申报；该主体按所在地海关要求完成企业备案、电子口岸卡介质/数字证书、传输 ID 与网关接入，并授权平台传输订单、商品、收件人与申报要素。',
      '外贸公司/代理出口路径：由商家与外贸公司/外综服企业签订代理出口或购销协议，由外贸公司作为出口或代理申报主体办理其海关、外汇/退税等资质与申报；平台只在授权范围内整理并传输订单、发票、装箱单等单证。',
      '商家自行申报时，由商家使用自己的进出口货物收发货人或跨境电商企业等资质完成备案并取得电子口岸卡介质或传输 ID；平台只提供工具与授权连接，不冒用商家身份。',
      '接入 CEB603/CEB604 时，dxpId、copCode/copName、电子签名与网关凭证归属于实际申报主体或其授权服务商；平台只按授权配置和使用，不改变申报主体，也不把平台自身登记为申报主体。'
    ],
    declarationSteps: [
      '两条履约路径：① 物流公司直发——由具备资质的物流/货代公司或其报关代理/报关行完成申报；② 外贸公司/代理出口——由外贸公司/外综服企业作为出口或代理申报主体办理。平台对两条路径都只做授权对接、单证准备与回执留存，不代替申报主体。',
      '清单核放：跨境电商企业、外贸公司/代理出口企业、其代理人或物流企业通过单一窗口或跨境电商通关服务平台向海关传输交易、物流等电子信息，并提交《中华人民共和国海关跨境电子商务零售进出口商品申报清单》；海关依指令审核、查验并放行。',
      '汇总申报：清单结关后，于次月 15 日前（遇法定节假日或休息日顺延至其后第一个工作日）按“八同原则”归并，形成《中华人民共和国海关出口货物报关单》向海关申报；未提交汇总申请的，每月 16 日系统按规则自动汇总生成报关单发送至单一窗口，由企业提取确认申报。',
      '汇总统计：跨境电商综合试验区内符合条件（不涉及出口征税、出口退税、许可证件管理，且单票价值在人民币 5000 元以内）的零售出口商品，可采取“清单核放、汇总统计”，不再汇总形成出口货物报关单。',
      '海关总署公告 2024 年第 167 号：9610 零售出口无需传输收款单电子信息，进一步简化单证。'
    ],
    eightSame: [
      '同一收发货人', '同一运输方式', '同一生产销售单位', '同一运抵国', '同一出境关别',
      '清单表体同一最终目的国', '同一 10 位海关商品编码', '同一币制'
    ],
    statisticsModes: [
      { code: 'B', label: 'B 汇总申报', rule: '商品编码填写 10 位海关编码，按“八同原则”汇总形成出口货物报关单。' },
      { code: 'A', label: 'A 简化申报（汇总统计）', rule: '适用于综试区符合条件的零售出口；商品编码前 4 位按税则归类、后 6 位补 0，第一法定计量单位按千克，不再汇总形成出口货物报关单。' }
    ],
    policies: [
      '海关总署公告 2018 年第 194 号：跨境电子商务零售进出口商品监管；9610 可采取“清单核放、汇总申报”，综试区符合条件可采取“清单核放、汇总统计”。',
      '海关总署公告 2018 年第 113 号：修订跨境电子商务统一版信息化系统企业接入报文规范；电子单证数据使用数字签名，报文规范参见《海关跨境统一版系统企业对接报文规范（试行）》。',
      '海关总署公告 2018 年第 219 号：跨境电子商务企业海关注册登记管理有关事宜。',
      '海关总署公告 2024 年第 167 号：进一步促进跨境电商出口发展，9610 零售出口无需传输收款单电子信息。'
    ],
    contacts: [
      { name: '海关服务热线', value: '12360' },
      { name: '中国电子口岸服务热线', value: '010-95198' }
    ],
    officialLinks: [
      { label: '中国国际贸易单一窗口官网', url: 'https://www.singlewindow.cn' },
      { label: '“单一窗口”标准版服务目录', url: 'http://cq.singlewindow.cn/UserHelper/Info.aspx?KEY=757a795f663646d89cca27bffcc40bc1' },
      { label: '跨境电商进出口申报办事指南（浙江单一窗口）', url: 'https://zj.singlewindow.cn/pen-portal/guide/basic.jspa?id=149' },
      { label: '开展 9610 业务需哪些准备操作（浙江单一窗口）', url: 'https://zj.singlewindow.cn/pen-portal/gov/detail.jspa?id=165043' },
      { label: '海关总署公告 2018 年第 113 号（单一窗口转发）', url: 'https://sd.singlewindow.cn/shouye/tonggao/2018/0905/3429.html' }
    ]
  },
  adapter: {
    standard: '9610 出口清单 CEB603Message / 出口清单回执 CEB604Message',
    note: '海关跨境统一版系统要求企业对接报文使用数字签名；传输协议、网关封装与密码产品以实际申报主体、所在地电子口岸或授权服务商联调为准。平台仅按实际申报主体授权提供系统集成，不作为申报主体。',
    modes: [
      { id: 'manual', name: '人工/清单导出（默认）', desc: '不发送外部请求；导出清单交实际申报主体/报关行，取得官方回执后人工录入。' },
      { id: 'broker_http', name: '报关行 / 外综服 / 物流授权网关', desc: '平台在授权范围内生成 CEB603 清单报文并提交给报关行、外综服或物流服务商网关，按 CEB604 回执推进状态；申报主体仍为具备资质的商家、外贸公司、物流公司或报关企业。' },
      { id: 'single_window_http', name: '实际申报主体授权的单一窗口 / 电子口岸网关', desc: '通过实际申报主体授权的网关或独立电子签名服务提交 CEB603 并解析 CEB604 回执；平台不冒用申报主体身份。' }
    ],
    boundary: '平台只生成待申报数据、报文与清单，并做授权传输与回执留存；平台不作为收发货人、报关企业或申报主体。未配置外部通道时系统只导出清单并允许人工录入官方回执，不会向海关发送请求或伪造回执；只有收到合法 CEB604 回执才推进为已申报/已放行。'
  }
};

SINGLE_WINDOW.officialLinks = SINGLE_WINDOW.export9610.officialLinks;

function pingpongGuide() { return PINGPONG; }
function singleWindowGuide() { return SINGLE_WINDOW; }

module.exports = {
  UPDATED_AT,
  PINGPONG,
  SINGLE_WINDOW,
  pingpongGuide,
  singleWindowGuide
};
