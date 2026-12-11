# Web 测试用例规则库

## 定位

`rules/` 目录存储的是**硬规则**，AI 在生成 Web 测试用例时**必须强制遵守**，不可选择性忽略。与 `references/` 目录的区别：

| 目录 | 性质 | 执行要求 |
|------|------|---------|
| `references/` | 参考文档 | 建议查阅，提供背景知识和示例 |
| `rules/` | 硬规则 | 必须遵守，优先级高于 references |

## 规则文件清单

| 文件 | 内容 | 优先级 |
|------|------|--------|
| `core_rules.md` | 红线原则、字段白名单、写入前自检清单 | 🔴 最高 |
| `test_design_rules.md` | 测试设计方法选择决策树与组合规则 | 🔴 最高 |
| `web_scenario_rules.md` | 常见 Web 场景的必测用例模板 | 🔴 最高 |
| `security_rules.md` | 安全测试标准用例模板与攻击 payload | 🔴 最高 |
| `quality_rules.md` | 质量评分细则与优化闭环规则 | 🟡 高 |
| `xmind_parsing_rules.md` | XMind 解析与叶子节点归并规则 | 🟡 高 |
| `common_mistakes.md` | 常见错误反模式库（持续更新训练） | 🟢 中 |

## AI 执行顺序

1. **先读必读规则**：执行任何测试用例生成任务前，至少读取 `core_rules.md` 与 `test_design_rules.md`；其余规则按 SKILL.md 的路由表按需读取，不要预读整个目录
2. **匹配场景**：根据需求描述匹配 `web_scenario_rules.md` 中的场景模板
3. **应用规则**：按 `core_rules.md` + `test_design_rules.md` + `security_rules.md` 设计用例
4. **质量自检**：按 `quality_rules.md` 自检评分
5. **反例检查**：按 `common_mistakes.md` 逐一排除已发现的错误模式
6. **归并纠正**：任务中发现新的常见错误，择机追加到 `common_mistakes.md`

## 持续训练机制

- **新发现 → 追加到 common_mistakes.md**：每次 AI 生成用例后发现新的遗漏场景或错误模式，应追加到 `common_mistakes.md`
- **新场景 → 追加到 web_scenario_rules.md**：遇到新的 Web 功能场景且生成稳定后，应补充到 `web_scenario_rules.md`
- **新攻击手法 → 追加到 security_rules.md**：安全测试领域出现新的攻击类型或 payload，应补充到 `security_rules.md`