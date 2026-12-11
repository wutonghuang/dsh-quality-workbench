"""Web 测试用例 Excel 生成器（旧版：一行一条用例）

与 excel_generator_v2.py 的关系：
- 旧版：一行一条用例，12 列不分步（本文件）
- 新版：步骤分行展示，非步骤列跨行合并（excel_generator_v2.py）

两者均可使用，根据用例输入格式选择对应脚本。
"""

from __future__ import annotations

import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any
# 控制台编码兜底：Windows 的 GBK 管道下直接打印 ✅/❌ 会 UnicodeEncodeError，整篇输出丢失
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


# 确保 scripts 目录在 sys.path 中
_SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from utils import (
    FIELD_IDX, FIELD_KEYS, PRIORITY_COLORS, ID_PATTERN, logger,
    _has_cjk, _calculate_char_width,
    load_test_cases_from_json, validate_case,
)

# openpyxl 导入
try:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter
    _HAS_OPENPYXL = True
except ImportError:
    _HAS_OPENPYXL = False

# 预编译正则表达式
# ID_PATTERN 已提升至 utils.py 作为单一数据源，此处从 utils 导入
# Excel 公式注入检测首字符集合（避免 regex 开销）
_EXCEL_INJECTION_CHARS = frozenset('=+-@\t\r')
# 模块路径不做硬性格式校验 — 需求模块名可含 /（如「双光谱摄像头/v1.0.0」），路径层数不固定
# 优先级分布不做硬性校验 — AI 根据需求自主把控分配，脚本仅统计不校验



def _calculate_column_widths(test_cases, headers):
    """根据内容动态计算列宽"""
    field_order = sorted(FIELD_IDX.keys(), key=lambda k: FIELD_IDX[k])
    base_widths = {
        'id': 14, 'name': 30, 'module': 15, 'tags': 18, 'precondition': 25,
        'steps': 35, 'expected': 35, 'mode': 8, 'remark': 25, 'status': 12,
        'owner': 10, 'priority': 8,
    }
    max_widths = {
        'id': 20, 'name': 50, 'module': 30, 'tags': 30, 'precondition': 40,
        'steps': 80, 'expected': 80, 'mode': 15, 'remark': 40, 'status': 15,
        'owner': 15, 'priority': 12,
    }

    content_widths = [base_widths[f] for f in field_order]

    for i, h in enumerate(headers):
        header_width = _calculate_char_width(h)
        content_widths[i] = max(content_widths[i], header_width)

    # 采样策略：≤50条全量遍历，>50条采样（前20条 + 均匀采样覆盖尾部）
    sample_size = len(test_cases)
    if sample_size > 50:
        step = max(1, sample_size // 30)
        sample_indices = list(range(0, min(20, sample_size))) + list(range(20, sample_size, step))
    else:
        sample_indices = range(sample_size)

    for idx in sample_indices:
        case = test_cases[idx]
        for i, field_name in enumerate(field_order):
            val = case[FIELD_IDX[field_name]]
            if val:
                if field_name in ('steps', 'expected'):
                    lines = str(val).split('\n')
                    line_max = max((_calculate_char_width(line) for line in lines), default=0)
                    content_widths[i] = max(content_widths[i], min(line_max, max_widths[field_name]))
                else:
                    char_width = _calculate_char_width(val)
                    content_widths[i] = max(content_widths[i], min(char_width, max_widths[field_name]))

    return [min(content_widths[i], max_widths[field_order[i]]) for i in range(len(headers))]


def _sanitize_excel_value(value):
    """防止 Excel 公式注入 + 超长字段截断 + 清理 Windows 换行符"""
    if not value or not isinstance(value, str):
        return value
    value = value.replace('\r\n', '\n').replace('\r', '\n')
    if len(value) > 32000:
        value = value[:32000] + '...'
    if value and value[0] in _EXCEL_INJECTION_CHARS:
        return "'" + value
    return value


def _generate_excel_file(test_cases, output_path):
    """生成 Excel 文件"""
    if not _HAS_OPENPYXL:
        raise ImportError("缺少 openpyxl 库：pip install openpyxl")

    wb = Workbook()
    ws = wb.active
    ws.title = "测试用例"

    header_font = Font(name='微软雅黑', bold=True, color='FFFFFF', size=11)
    header_fill = PatternFill(start_color='4472C4', end_color='4472C4', fill_type='solid')
    header_alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    thin_border = Border(
        left=Side(style='thin'), right=Side(style='thin'),
        top=Side(style='thin'), bottom=Side(style='thin')
    )

    headers = ['用例编号', '用例名称', '所属模块', '标签', '前置条件', '步骤描述',
               '预期结果', '编辑模式', '备注', '用例状态', '责任人', '用例等级']
    for col, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col, value=h)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = header_alignment
        cell.border = thin_border

    priority_fills = {
        p: PatternFill(start_color=c, end_color=c, fill_type='solid')
        for p, c in PRIORITY_COLORS.items()
    }
    cell_font = Font(name='微软雅黑', size=10)
    cell_alignment = Alignment(vertical='center', wrap_text=True)

    for row_idx, case in enumerate(test_cases, 2):
        for col_idx, val in enumerate(case, 1):
            safe_val = _sanitize_excel_value(val)
            cell = ws.cell(row=row_idx, column=col_idx, value=safe_val)
            cell.font = cell_font
            cell.alignment = cell_alignment
            cell.border = thin_border
        priority = case[FIELD_IDX['priority']]
        if priority in priority_fills:
            ws.cell(row=row_idx, column=FIELD_IDX['priority'] + 1).fill = priority_fills[priority]

    widths = _calculate_column_widths(test_cases, headers)
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    for row_idx, case in enumerate(test_cases, 2):
        max_lines = 0
        has_cjk = False
        for col_idx in range(len(case)):
            val = case[col_idx] or ''
            if val:
                lines = val.count('\n') + 1
                max_lines = max(max_lines, lines)
                if not has_cjk:
                    has_cjk = _has_cjk(val)
        line_height = 20 if has_cjk else 15
        ws.row_dimensions[row_idx].height = max(30, max(1, max_lines) * line_height)

    ws.freeze_panes = 'A2'
    wb.save(output_path)
    return output_path


# ============================================================
# 数据合并处理
# ============================================================

def _scan_json_files(modules_data_dir):
    """扫描 modules_data 目录，获取所有 JSON 文件列表"""
    if not os.path.isdir(modules_data_dir):
        logger.error(f"modules_data 目录不存在：{modules_data_dir}")
        return []

    json_files = []
    for f in sorted(os.listdir(modules_data_dir)):
        if f.lower().endswith('.json'):
            json_files.append(os.path.join(modules_data_dir, f))

    if not json_files:
        logger.warning(f"modules_data 目录中未找到 JSON 文件：{modules_data_dir}")

    return json_files


def _load_all_modules(json_files):
    """加载所有 JSON 文件，返回合并后的用例列表"""
    all_cases = []
    skipped = []

    for json_path in json_files:
        file_name = os.path.basename(json_path)
        cases = load_test_cases_from_json(json_path)
        if cases is None:
            skipped.append(file_name)
            continue
        all_cases.extend(cases)

    total_files = len(json_files)
    loaded = total_files - len(skipped)
    total_cases = len(all_cases)
    if skipped:
        logger.warning(f"  加载 {loaded}/{total_files} 个文件，共 {total_cases} 条用例（跳过 {len(skipped)} 个失败文件: {', '.join(skipped)}）")
    else:
        logger.info(f"  加载 {loaded} 个文件，共 {total_cases} 条用例")

    return all_cases


def _deduplicate_and_renumber(all_cases, strategy='first'):
    """单次遍历：去重 + 重新编号

    基于名称、步骤、预期、模块、标签、优先级六元组去重（包含 module 避免跨功能点误删，
    包含 tags 保留维度标注差异，包含 priority 避免不同优先级的用例被误删），同时按功能点前缀重新编号。

    Args:
        all_cases: 测试用例列表，每个元素为 12 字段列表
        strategy: 去重保留策略
            - 'first': 保留首次出现的用例（默认）
            - 'last': 保留最后出现的用例（覆盖前面的版本）

    Returns:
        tuple: (kept, duplicates, eliminated_features)
            - kept: 去重并重新编号后的用例列表（元素为原列表的副本）
            - duplicates: 被移除的重复项信息列表
            - eliminated_features: 用例被完全消除的功能点集合
    """
    seen = {}
    duplicates = []
    kept = []
    prefix_counter = defaultdict(int)

    # 预计算所有用例的 prefix，避免在循环体内重复调用 ID_PATTERN.match()
    prefixes = []
    for case in all_cases:
        old_id = case[FIELD_IDX['id']] or ''
        match = ID_PATTERN.match(old_id)
        prefixes.append(match.group(1).rstrip('-') if match else 'GEN')

    # 统计去重前每个功能点的用例数
    before_by_feature = defaultdict(int)
    for prefix in prefixes:
        before_by_feature[prefix] += 1

    for idx, case in enumerate(all_cases):
        prefix = prefixes[idx]
        name = (case[FIELD_IDX['name']] or '').strip().lower()
        steps = (case[FIELD_IDX['steps']] or '').strip().lower()
        expected = (case[FIELD_IDX['expected']] or '').strip().lower()
        module = (case[FIELD_IDX['module']] or '').strip().lower()
        tags_raw = (case[FIELD_IDX['tags']] or '').strip().lower()
        tags_parts = sorted([t.strip() for t in tags_raw.split(';') if t.strip()])
        tags = ';'.join(tags_parts)
        priority = (case[FIELD_IDX['priority']] or '').strip()
        # 去重 key 不包含 id 字段：两条编号不同但内容完全相同的用例视为重复
        # 去重后统一重新编号，避免出现跳号，保证输出编号连续
        key = (name, steps, expected, module, tags, priority)

        if key in seen:
            kept_idx, first_case = seen[key]
            if strategy == 'last':
                duplicates.append({
                    'removed_id': first_case[FIELD_IDX['id']],
                    'removed_name': first_case[FIELD_IDX['name']],
                    'kept_id': case[FIELD_IDX['id']],
                    'kept_name': case[FIELD_IDX['name']],
                })
                case_copy = list(case)
                case_copy[FIELD_IDX['id']] = f"TC-WEB-{prefix}-{prefix_counter[prefix]}"
                kept[kept_idx] = case_copy
                seen[key] = (kept_idx, case_copy)
            else:
                duplicates.append({
                    'removed_id': case[FIELD_IDX['id']],
                    'removed_name': case[FIELD_IDX['name']],
                    'kept_id': first_case[FIELD_IDX['id']],
                    'kept_name': first_case[FIELD_IDX['name']],
                })
            continue

        case_copy = list(case)
        prefix_counter[prefix] += 1
        case_copy[FIELD_IDX['id']] = f"TC-WEB-{prefix}-{prefix_counter[prefix]}"

        kept.append(case_copy)
        seen[key] = (len(kept) - 1, case_copy)

    # 检测被完全去重消除的功能点
    eliminated_features = set()
    for feature, before in before_by_feature.items():
        after = prefix_counter.get(feature, 0)
        if before > 0 and after == 0:
            eliminated_features.add(feature)

    return kept, duplicates, eliminated_features


def _to_case_dict(case):
    """将 list 格式的用例转为 dict 格式"""
    return {k: case[FIELD_IDX[k]] if FIELD_IDX[k] < len(case) else '' for k in FIELD_KEYS}


def _post_validate(test_cases):
    """合并后自动验证：检查用例质量并输出验证报告

    检查项：字段级验证（调用 validate_case）：编号格式、STEP 对齐、必填字段

    Returns:
        dict: 验证结果
    """
    total = len(test_cases)
    if total == 0:
        return {'passed': False, 'issues': ['没有测试用例可验证']}

    issues = []
    warnings = []

    field_issues = []
    for case in test_cases:
        case_dict = _to_case_dict(case)
        module_full = case_dict['module'] or ''
        # 取 module 路径最后一级作为功能点名称用于错误提示
        module_name = module_full.rsplit('/', 1)[-1] if module_full else ''
        field_issues.extend(validate_case(case_dict, module_name))
    if field_issues:
        issues.extend(field_issues)

    # 优先级分布参考提示（非硬性约束，仅供参考）
    if total >= 5:
        pri_counter = Counter(c[FIELD_IDX['priority']] for c in test_cases)
        pri_reference = {
            'P0': '5-15%',
            'P1': '40-55%',
            'P2': '20-35%',
            'P3': '5-15%',
        }
        ref_parts = []
        for pri in ['P0', 'P1', 'P2', 'P3']:
            cnt = pri_counter.get(pri, 0)
            ratio = cnt / total
            ref_parts.append(f"{pri}={ratio:.0%}（参考{pri_reference[pri]}）")
        warnings.append(f"优先级分布: {', '.join(ref_parts)} — 仅供参考，实际以需求为准")

    passed = len(issues) == 0
    result = {
        'passed': passed,
        'total': total,
        'issues': issues,
        'warnings': warnings,
    }

    if passed and not warnings:
        logger.info(f"  [OK] 后验证通过：{total} 条用例全部合规")
    else:
        if issues:
            for issue in issues:
                logger.warning(f"  [WARN] {issue}")
        if warnings:
            for warning in warnings:
                logger.info(f"  [TIP] {warning}")

    return result


def _build_overview_section(requirement_name, rel_path, total, unique_module_paths, total_before, quality=None):
    """构建测试用例概述章节"""
    lines = [
        f"# {requirement_name or '测试用例'} - 测试说明书",
        "",
        f"**生成时间**: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        "",
        "## 测试用例概述",
        "",
        f"- **文件格式**: Excel(.xlsx)",
        f"- **输出文件**: {rel_path}",
        f"- **测试用例总数**: {total}",
        f"- **覆盖模块路径数**: {len(unique_module_paths)}",
    ]
    if quality and quality.get('total_score') and quality['total_score'] != 'AI待评估':
        lines.append(f"- **质量评分**: {quality['total_score']}分 (等级: {quality['grade']})")
    if total_before is not None and total_before != total:
        lines.extend([
            f"- **去重前总数**: {total_before}",
            f"- **去重后总数**: {total}",
            f"- **去重消除**: {total_before - total} 条重复用例",
        ])
    lines.append("")
    return lines


def _build_statistics_section(test_cases, total):
    """构建统计信息章节（优先级、模块、标签分布）"""
    pri_counter = Counter(c[FIELD_IDX['priority']] for c in test_cases)
    mod_counter = Counter(c[FIELD_IDX['module']] for c in test_cases)

    lines = [
        "## 统计信息",
        "",
        "### 优先级分布",
        "",
        "| 优先级 | 数量 | 占比 |",
        "|--------|------|------|",
    ]
    for p in ['P0', 'P1', 'P2', 'P3']:
        cnt = pri_counter.get(p, 0)
        if cnt > 0:
            lines.append(f"| {p} | {cnt} | {cnt / total * 100:.1f}% |")

    lines.extend([
        "",
        "### 模块分布",
        "",
        "| 模块 | 数量 | 占比 |",
        "|------|------|------|",
    ])
    for m, cnt in mod_counter.most_common():
        lines.append(f"| {m} | {cnt} | {cnt / total * 100:.1f}% |")

    tag_counter = Counter()
    for case in test_cases:
        tags_str = case[FIELD_IDX['tags']] or ''
        for tag in tags_str.split(';'):
            tag = tag.strip()
            if tag:
                tag_counter[tag] += 1

    if tag_counter:
        lines.extend([
            "",
            "### 标签分布",
            "",
            "| 标签 | 数量 | 占比 |",
            "|------|------|------|",
        ])
        for tag, cnt in tag_counter.most_common():
            lines.append(f"| {tag} | {cnt} | {cnt / total * 100:.1f}% |")

    return lines


def _build_rules_section(validation_result=None):
    """构建核心验证规则和使用建议章节"""
    lines = [
        "## 核心验证规则",
        "",
        "- 所有用例编号格式为 `TC-WEB-{功能点名称}-{序号}`",
        "- 步骤与预期结果一一对应（STEP 模式）",
        "- 优先级定义：P0=核心流程/高风险，P1=主要功能，P2=边界/异常，P3=低频场景",
        "",
    ]

    if validation_result:
        issues = validation_result.get('issues', [])
        warnings = validation_result.get('warnings', [])
        if issues or warnings:
            lines.extend([
                "### 验证报告",
                "",
            ])
            if issues:
                lines.append("**问题列表：**")
                for issue in issues:
                    lines.append(f"- ⚠️ {issue}")
                lines.append("")
            if warnings:
                lines.append("**优化建议：**")
                for warning in warnings:
                    lines.append(f"- 💡 {warning}")
                lines.append("")

    lines.extend([
        "## 使用建议",
        "",
        "1. 根据实际项目情况调整用例优先级",
        "2. 建议结合业务场景补充更多端到端用例",
        "3. 需求变更时及时更新对应测试用例",
        "4. 评审阶段重点关注 P0 和 P1 级别用例",
        "",
    ])
    return lines


def parse_ai_quality_score(ai_suggestions: str | None) -> dict[str, Any]:
    """从 AI 建议的 Markdown 文本中解析质量评分数据

    支持多种格式变体：
    - 综合评分: **96分** (等级: A)
    - 综合评分：**88 分**（等级：B）
    - 综合评分: 85分, 等级: B
    - 综合评分: **90.5分** (等级: A)
    """
    if not ai_suggestions or not ai_suggestions.strip():
        return {"total_score": "AI待评估", "grade": "N/A", "details": []}

    total_score = "AI待评估"
    grade = "N/A"

    # 步骤 1：定位「综合评分」所在行
    score_section = re.search(
        r'综合评分\s*[：:]\s*(.+)',
        ai_suggestions
    )
    if score_section:
        score_line = score_section.group(1)
        # 步骤 2a：提取分数 — 匹配行中第一个「数字.可选小数」后紧跟「分」
        score_match = re.search(r'(\d+\.?\d*)\s*分', score_line)
        if score_match:
            total_score = score_match.group(1)
        # 步骤 2b：提取等级 — 优先匹配「等级: X」格式
        grade_match = re.search(r'等级\s*[：:]\s*\*{0,2}\s*([A-F])\s*\*{0,2}', score_line)
        if grade_match:
            grade = grade_match.group(1)
        else:
            # 回退：匹配括号中的等级字母，如 (A) / （B）
            grade_match = re.search(r'[（(]\s*\*{0,2}\s*([A-F])\s*\*{0,2}\s*[）)]', score_line)
            if grade_match:
                grade = grade_match.group(1)
            else:
                # 最后回退：匹配逗号后无「等级」标签的格式，如「85分, B」
                grade_match = re.search(r'[，,]\s*\*{0,2}\s*([A-F])\s*\*{0,2}', score_line)
                if grade_match:
                    grade = grade_match.group(1)

    details = []
    section_match = re.search(r'##\s*质量评分\s*\n(.*?)(?=\n##\s|\n*\Z)', ai_suggestions, re.DOTALL)
    if section_match:
        section_text = section_match.group(1)
        table_rows = re.findall(r'^\|\s*(.+?)\s*\|\s*(\d+\.?\d*)\s*/\s*(\d+)\s*\|\s*\d+\s*\|\s*(.*?)\s*\|', section_text, re.MULTILINE)
        for row in table_rows:
            details.append({
                'dim': row[0].strip(),
                'score': row[1].strip(),
                'max': row[2].strip(),
                'desc': row[3].strip(),
            })

    return {
        'total_score': total_score,
        'grade': grade,
        'details': details,
    }


def _build_ai_suggestions_section(ai_suggestions):
    """构建 AI 分析建议章节

    将 ai_suggestions 内容嵌入到说明书的「AI 分析建议」章节中。
    自动检测并跳过已存在的 `## AI 分析建议` 标题，避免重复嵌套。

    当未传入 ai_suggestions 时，生成可编辑模板占位符。
    AI 在脚本生成说明书后，直接编辑 `## AI 分析建议` 章节填充质量评估内容，
    无需再创建独立的 ai_suggestions.md 文件。
    """
    lines = [
        "## AI 分析建议",
        "",
    ]

    if not ai_suggestions or not ai_suggestions.strip():
        lines.extend([
            "<!-- AI 在此直接填充质量评估内容（无需创建 ai_suggestions.md） -->",
            "",
            "### 质量评分",
            "",
            "> 请补充综合评分与分维度评分（参考维度：功能点覆盖率、测试维度覆盖、安全测试深度、用例设计规范性）。",
            "",
            "### 覆盖分析",
            "",
            "> 请补充功能点覆盖表与测试维度覆盖表。",
            "",
            "### 薄弱项提示",
            "",
            "> 请列出薄弱项。",
            "",
            "### 改进建议",
            "",
            "> 请列出改进建议。",
            "",
        ])
    else:
        if re.search(r'^##\s*AI\s*分析建议\s*$', ai_suggestions, re.MULTILINE):
            adjusted = re.sub(r'^##\s*AI\s*分析建议\s*$', '', ai_suggestions, flags=re.MULTILINE).strip()
            lines.append(adjusted)
        else:
            # 将前两级标题降一级以嵌入到 ## AI 分析建议 下
            # ## → ###, ### → ####, 更深的标题（####+）保持不变避免层级过深
            # 逐行处理避免两次 re.sub 顺序执行导致 ## 被误降两级（## → ### → ####）
            downgraded_lines = []
            for line in ai_suggestions.split('\n'):
                if line.startswith('### '):
                    downgraded_lines.append('#' + line)
                elif line.startswith('## '):
                    downgraded_lines.append('#' + line)
                else:
                    downgraded_lines.append(line)
            adjusted = '\n'.join(downgraded_lines)
            lines.append(adjusted)
        lines.append("")

    return lines


def _generate_usage_guide(test_cases, output_path, requirement_name="", ai_suggestions="", result_meta=None):
    """生成测试说明书 Markdown 文件"""
    if result_meta is None:
        result_meta = {}
    total_before = result_meta.get('total_before')
    validation_result = result_meta.get('validation')
    total = len(test_cases)
    unique_module_paths = set(c[FIELD_IDX['module']] for c in test_cases if c[FIELD_IDX['module']])

    try:
        rel_path = os.path.relpath(output_path).replace('\\', '/')
    except (ValueError, OSError):
        rel_path = output_path.replace('\\', '/')

    lines = []
    lines.extend(_build_overview_section(requirement_name, rel_path, total, unique_module_paths, total_before, result_meta.get('quality')))
    lines.extend(_build_statistics_section(test_cases, total))
    lines.extend(_build_rules_section(validation_result))
    lines.extend(_build_ai_suggestions_section(ai_suggestions))

    while lines and lines[-1] == "":
        lines.pop()
    lines.append("")

    return "\n".join(lines)


# ============================================================
# 合并管道（去重→验证→生成Excel→生成说明书→输出结果）
# ============================================================

def _run_merge_pipeline(all_cases, output_dir, requirement_name, ai_suggestions):
    """合并管道：去重→验证→生成Excel→生成说明书→输出结果

    Args:
        all_cases: 用例列表（12字段列表格式）
        output_dir: 输出目录
        requirement_name: 需求名称
        ai_suggestions: AI 分析建议文本

    Returns:
        dict: 生成结果
    """
    total_before = len(all_cases)
    if total_before == 0:
        logger.warning("  [WARN] 没有测试用例可合并，将生成空 Excel 文件")
    deduped_cases, removed_info, eliminated_features = _deduplicate_and_renumber(all_cases)
    total_after = len(deduped_cases)

    if eliminated_features:
        for feat in sorted(eliminated_features):
            logger.warning(f"  [WARN] 以下功能点被完全去重消除: {feat}")

    validation_result = _post_validate(deduped_cases)

    logger.info("\n生成 Excel 文件...")
    safe_name = re.sub(r'[\\/:*?"<>|]', '_', requirement_name) if requirement_name else 'Unnamed'
    if not safe_name or safe_name.strip('_') == '':
        safe_name = 'Unnamed'

    output_path = os.path.join(output_dir, f"{safe_name}_测试用例集.xlsx")
    try:
        _generate_excel_file(deduped_cases, output_path)
        logger.info(f"  [OK] Excel 生成成功: {os.path.basename(output_path)}")
    except (OSError, ValueError) as e:
        logger.error(f"  [FAIL] Excel 生成失败: {e}")
        return {'success': False, 'errors': [str(e)]}

    quality = parse_ai_quality_score(ai_suggestions)
    if quality.get('total_score') and quality['total_score'] != 'AI待评估':
        logger.info(f"  [SCORE] 质量评分: {quality['total_score']}分 (等级: {quality['grade']})")
    else:
        logger.info(f"  [SCORE] 质量评分: AI待评估 (等级: N/A)")

    guide_path = os.path.join(output_dir, f"{safe_name}_测试说明书.md")
    try:
        result_meta = {
            'quality': quality,
            'total_before': total_before,
            'validation': validation_result,
        }
        guide_content = _generate_usage_guide(deduped_cases, output_path, requirement_name, ai_suggestions, result_meta)
        with open(guide_path, 'w', encoding='utf-8') as f:
            f.write(guide_content)
        logger.info(f"  [OK] 测试说明书生成成功: {os.path.basename(guide_path)}")
    except OSError as e:
        logger.error(f"  [FAIL] 测试说明书生成失败: {e}")
        guide_path = None

    dup_info = f", 去重 {len(removed_info)} 组" if removed_info else ""
    valid_info = f"[OK] 通过" if validation_result['passed'] else f"[WARN] {len(validation_result['issues'])} 个问题"
    logger.info(f"\n[OK] 合并完成：{total_before}->{total_after} 条用例{dup_info}，后验证 {valid_info}")
    logger.info(f"  [FILE] {os.path.basename(output_path)}")
    if guide_path:
        logger.info(f"  [FILE] {os.path.basename(guide_path)}")

    return {
        'success': True,
        'output_path': output_path,
        'guide_path': guide_path,
        'total_before': total_before,
        'total_after': total_after,
        'duplicates_removed': len(removed_info),
        'validation': validation_result,
        'quality': quality,
    }


# ============================================================
# 主入口函数
# ============================================================

def generate_excel(modules_data_dir: str, output_dir: str | None = None, requirement_name: str = "测试用例", ai_suggestions: str = "") -> dict[str, Any]:
    """合并 modules_data 目录下所有 JSON 文件，生成最终 Excel

    Args:
        modules_data_dir: modules_data 目录路径
        output_dir: 输出目录（默认使用 modules_data_dir 的父目录）
        requirement_name: 需求名称（用于文件名）
        ai_suggestions: AI 对测试用例的分析建议（可选）

    Returns:
        dict: 生成结果
    """
    logger.info("=" * 70)
    logger.info("[PACK] Web 测试用例模块数据合并")
    logger.info("=" * 70)

    modules_data_dir = os.path.abspath(modules_data_dir)

    json_files = _scan_json_files(modules_data_dir)
    if not json_files:
        return {'success': False, 'errors': [f"modules_data 目录中未找到 JSON 文件：{modules_data_dir}"]}

    logger.info(f"发现 {len(json_files)} 个 JSON 文件")

    all_cases = _load_all_modules(json_files)

    if output_dir is None:
        output_dir = os.path.dirname(os.path.abspath(modules_data_dir))
    os.makedirs(output_dir, exist_ok=True)

    return _run_merge_pipeline(all_cases, output_dir, requirement_name, ai_suggestions)


# ============================================================
# CLI 入口
# ============================================================

def main():
    """CLI 入口：合并 modules_data 目录生成 Excel"""
    import argparse

    parser = argparse.ArgumentParser(
        description='Web 测试用例 Excel 生成器 - 合并 modules_data 目录',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""使用方式:
  python excel_generator.py -m outputs/web-test-case-generator/test_cases/modules_data -o outputs/web-test-case-generator/test_cases -n "购物车"

  # 带 AI 建议文件
  python excel_generator.py -m outputs/web-test-case-generator/test_cases/modules_data -o outputs/web-test-case-generator/test_cases -n "购物车" -af outputs/web-test-case-generator/test_cases/ai_suggestions.md"""
    )
    parser.add_argument('--modules-dir', '-m', required=True, help='modules_data 目录路径')
    parser.add_argument('--output-dir', '-o', default=None, help='输出目录（默认使用 modules_data 的父目录）')
    parser.add_argument('--requirement-name', '-n', default='测试用例', help='需求名称（用于文件名）')
    parser.add_argument('--ai-suggestions', '-a', default='', help='AI 分析建议（用 \\n 转义换行符）')
    parser.add_argument('--ai-suggestions-file', '-af', default=None, help='从文件读取 AI 分析建议（避免 shell 转义问题）')
    args = parser.parse_args()

    # 处理 AI 建议
    if args.ai_suggestions_file:
        if os.path.exists(args.ai_suggestions_file):
            with open(args.ai_suggestions_file, 'r', encoding='utf-8') as f:
                args.ai_suggestions = f.read()
            logger.info(f"  [OK] 从文件读取 AI 建议: {args.ai_suggestions_file}")
        else:
            logger.error(f"  [FAIL] AI 建议文件不存在: {args.ai_suggestions_file}")
            sys.exit(1)
    elif args.ai_suggestions:
        args.ai_suggestions = args.ai_suggestions.replace('\\n', '\n')
        logger.info(f"  [OK] 从命令行参数读取 AI 建议（已处理换行符转义）")

    if not os.path.isdir(args.modules_dir):
        logger.error(f"[FAIL] modules_data 目录不存在: {args.modules_dir}")
        sys.exit(1)
    result = generate_excel(
        modules_data_dir=args.modules_dir,
        output_dir=args.output_dir,
        requirement_name=args.requirement_name,
        ai_suggestions=args.ai_suggestions,
    )

    if result.get('success'):
        logger.info(f"\n[OK] 合并成功！输出文件：{result.get('output_path')}")
    else:
        logger.error(f"\n[FAIL] 合并失败：{result.get('errors', ['未知错误'])}")
        sys.exit(1)


if __name__ == "__main__":
    main()
