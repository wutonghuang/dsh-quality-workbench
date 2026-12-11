# Web 端功能测试用例生成器

根据 Web 功能描述或需求文档，自动生成覆盖功能测试和安全测试两大维度的测试用例，输出 Excel(.xlsx) 格式。

## 规则库优先

所有规则文件位于 `rules/` 目录，AI 生成用例前**必须优先读取**：

- **[核心规则](rules/core_rules.md)** — 红线原则、字段白名单、写入前自检清单
- **[Web场景规则库](rules/web_scenario_rules.md)** — 11 种常见 Web 场景的必测模板
- **[安全测试规则库](rules/security_rules.md)** — 6 类安全攻击标准模板与 payload
- **[测试设计规则库](rules/test_design_rules.md)** — 测试方法选择决策树
- **[质量规则库](rules/quality_rules.md)** — 评分细则与优化闭环
- **[XMind解析规则库](rules/xmind_parsing_rules.md)** — 节点过滤与叶子归并规则
- **[常见错误库](rules/common_mistakes.md)** — 反模式知识库（持续训练）

## 快速开始

AI 一次性收集需求参数后，自动完成：分析需求 → 设计用例 → 写入 JSON → 合并生成 Excel → AI 直接编辑说明书补充质量评估。

```bash
# 格式=1（新版，默认）：步骤分行展示，非步骤列跨行合并
python scripts/excel_generator_v2.py -m outputs/web-test-case-generator/test_cases/modules_data -o outputs/web-test-case-generator/test_cases -n "需求名称"

# 格式=2（旧版）：一行一条用例，12 列不分步
python scripts/excel_generator.py -m outputs/web-test-case-generator/test_cases/modules_data -o outputs/web-test-case-generator/test_cases -n "需求名称"
```

脚本执行成功后，AI 直接编辑生成的 `{需求名称}_测试说明书_v2.md`（或 `_测试说明书.md`），
在 `## AI 分析建议` 章节中填充质量评估内容，无需再创建独立的 `ai_suggestions.md` 文件。

> 完整 AI 执行流程、参数说明及异常处理指引见 **[SKILL.md](SKILL.md)**。

## 安装依赖

```bash
pip install -r requirements.txt
```

## 文件结构

```text
web-test-case-generator/
├── SKILL.md                  # AI 执行流程（权威参考）
├── README.md                 # 本文件
├── rules/                    # 硬规则库（AI 必须遵守）
│   ├── README.md
│   ├── core_rules.md
│   ├── web_scenario_rules.md
│   ├── security_rules.md
│   ├── test_design_rules.md
│   ├── quality_rules.md
│   ├── xmind_parsing_rules.md
│   └── common_mistakes.md
├── scripts/                  # 核心脚本
│   ├── excel_generator.py    # Excel 生成器（旧版）
│   ├── excel_generator_v2.py # Excel 生成器（新版，推荐）
│   ├── parse_xmind.py        # XMind 需求文档解析工具
│   ├── utils.py              # 公共工具函数
│   └── __init__.py           # 包初始化
├── references/               # 参考文档
│   ├── excel_fields.md
│   ├── web_test_methods.md
│   ├── web_test_examples.md
│   └── test_case_schema.json
├── examples/                 # 示例输出（登录功能的一次完整产出）
│   ├── README.md
│   ├── modules_data/         # 按功能点拆分的用例 JSON（01_登录表单 / 02_登录安全 / 03_登录体验）
│   ├── 登录功能_测试用例集_v2.xlsx
│   └── 登录功能_测试说明书_v2.md
├── .gitignore
└── requirements.txt
```

## 参考文档

- [核心规则](rules/core_rules.md)
- [Web 场景规则库](rules/web_scenario_rules.md)
- [安全测试规则库](rules/security_rules.md)
- [测试设计规则库](rules/test_design_rules.md)
- [Excel 字段说明](references/excel_fields.md)
- [Web 测试设计方法](references/web_test_methods.md)
- [Web 测试用例示例](references/web_test_examples.md)