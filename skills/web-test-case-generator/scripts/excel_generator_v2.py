"""Web 测试用例 Excel 生成器 - 新版（格式=1）

功能：将 modules_data/ 目录下按功能点生成的多个 JSON 文件合并，
      去重、重新编号后生成阶梯式 Excel 文件（每步骤独立一行，非步骤列跨行合并）。
      参考模板：测试用例模版.xlsx（步骤分行 + 合并单元格）

使用方式：
    from excel_generator_v2 import generate_excel_v2
    result = generate_excel_v2(
        modules_data_dir="output/modules_data",
        output_dir="output",
        requirement_name="用户登录"
    )

注意：此文件为新版生成器，不破坏现有 excel_generator.py 的任何逻辑。
"""

from __future__ import annotations

import os
import re as _re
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
    from openpyxl.utils import column_index_from_string
    _HAS_OPENPYXL = True
except ImportError:
    _HAS_OPENPYXL = False

# 去除步骤序号的正则，如 "1. 输入账号" → "输入账号"
_LEADING_NUM_RE = _re.compile(r'^\d+\.\s*')

# Excel 公式注入检测首字符集合
_EXCEL_INJECTION_CHARS = frozenset('=+-@\t\r')


def _strip_number(text):
    """去除步骤前的序号，如 '1. 输入账号' → '输入账号'"""
    if text:
        return _LEADING_NUM_RE.sub('', text)
    return text


# ============================================================
# 列定义（新版 12 列，与旧版一致，但步骤分行展示）
# ============================================================

# 新版 Excel 列名（12列，含用例编号）
V2_HEADERS = ['用例编号', '用例名称', '所属模块', '标签', '前置条件',
              '步骤描述', '预期结果', '编辑模式', '备注', '用例状态',
              '责任人', '用例等级']

# 需合并的非步骤列索引（0-based）：除步骤描述(5)、预期结果(6)外的所有列
# 即 [0,1,2,3,4,7,8,9,10,11]
MERGE_COL_INDICES = [i for i in range(12) if i not in (5, 6)]

# JSON 12 字段顺序（与 utils.FIELD_KEYS 一致）
FIELDS = ['id', 'name', 'module', 'tags', 'precondition', 'steps', 'expected',
          'mode', 'remark', 'status', 'owner', 'priority']


def _sanitize_excel_value(value):
    """防止 Excel 公式注入 + 超长字段截断 + 清理换行符"""
    if not value or not isinstance(value, str):
        return value
    value = value.replace('\r\n', '\n').replace('\r', '\n')
    if len(value) > 32000:
        value = value[:32000] + '...'
    if value and value[0] in _EXCEL_INJECTION_CHARS:
        return "'" + value
    return value


def _split_steps(case_list):
    """将 12 字段列表展开为阶梯行

    将 steps/expected 按 \\n 拆分为多行，
    非步骤列仅在第一行填充，其余行留空供合并单元格使用。

    Args:
        case_list: 12 字段列表 [id, name, module, tags, precondition, steps, expected,
                                 mode, remark, status, owner, priority]

    Returns:
        list[list]: 展开后的行列表，每行也是 12 字段列表
    """
    steps_raw = case_list[FIELD_IDX['steps']] or ''
    expected_raw = case_list[FIELD_IDX['expected']] or ''
    step_lines = steps_raw.split('\n') if steps_raw else ['']
    exp_lines = expected_raw.split('\n') if expected_raw else ['']
    # 统一行数：取最大行数
    max_lines = max(len(step_lines), len(exp_lines), 1)
    # 补全到相同行数
    while len(step_lines) < max_lines:
        step_lines.append('')
    while len(exp_lines) < max_lines:
        exp_lines.append('')

    rows = []
    for i in range(max_lines):
        row = [''] * 12
        if i == 0:
            # 第一行：填充全部字段，但 steps/expected 取拆分后的第一行
            for j in range(12):
                row[j] = case_list[j]
            row[5] = _strip_number(step_lines[0])
            row[6] = _strip_number(exp_lines[0])
        else:
            # 后续行：仅填充 steps(5) 和 expected(6)，去除序号
            row[5] = _strip_number(step_lines[i])
            row[6] = _strip_number(exp_lines[i])
        rows.append(row)

    return rows


def _calculate_column_widths_v2(expanded_rows, headers):
    """根据内容动态计算列宽（适配新版阶梯结构）"""
    field_order = FIELDS
    base_widths = {
        'id': 14, 'name': 30, 'module': 15, 'tags': 18, 'precondition': 25,
        'steps': 35, 'expected': 35, 'mode': 8, 'remark': 25, 'status': 12,
        'owner': 10, 'priority': 8,
    }
    max_widths = {
        'id': 20, 'name': 50, 'module': 30, 'tags': 30, 'precondition': 40,
        'steps': 80, 'expected': 80, 'mode': 15, 'remark': 40, 'owner': 15,
        'status': 15, 'priority': 12,
    }

    content_widths = [base_widths[f] for f in field_order]

    # 表头宽度
    for i, h in enumerate(headers):
        header_width = _calculate_char_width(h)
        content_widths[i] = max(content_widths[i], header_width)

    # 采样策略
    sample_size = len(expanded_rows)
    if sample_size > 80:
        step = max(1, sample_size // 40)
        sample_indices = list(range(0, min(30, sample_size))) + list(range(30, sample_size, step))
    else:
        sample_indices = range(sample_size)

    for idx in sample_indices:
        row = expanded_rows[idx]
        for i, field_name in enumerate(field_order):
            val = row[i] or ''
            if val:
                if field_name in ('steps', 'expected'):
                    lines = str(val).split('\n')
                    line_max = max((_calculate_char_width(line) for line in lines), default=0)
                    content_widths[i] = max(content_widths[i], min(line_max, max_widths[field_name]))
                else:
                    char_width = _calculate_char_width(val)
                    content_widths[i] = max(content_widths[i], min(char_width, max_widths[field_name]))

    return [min(content_widths[i], max_widths[field_order[i]]) for i in range(len(headers))]


def _generate_excel_v2_file(expanded_rows, case_groups, output_path):
    """生成新版 Excel 文件（阶梯式 + 合并单元格）

    Args:
        expanded_rows: 展开后的完整行列表（12字段每行）
        case_groups: 用例分组信息 [(start_row, row_count, case), ...]
                     start_row: 在 expanded_rows 中的起始索引
                     row_count: 该用例占用的行数
                     case: 原始 12 字段列表
        output_path: 输出文件路径
    """
    if not _HAS_OPENPYXL:
        raise ImportError("缺少 openpyxl 库：pip install openpyxl")

    wb = Workbook()
    ws = wb.active
    ws.title = "测试用例"

    # === 样式定义 ===
    header_font = Font(name='微软雅黑', bold=True, color='FFFFFF', size=11)
    header_fill = PatternFill(start_color='4472C4', end_color='4472C4', fill_type='solid')
    header_alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    thin_border = Border(
        left=Side(style='thin'), right=Side(style='thin'),
        top=Side(style='thin'), bottom=Side(style='thin')
    )
    cell_font = Font(name='微软雅黑', size=10)
    cell_alignment = Alignment(vertical='center', wrap_text=True)

    priority_fills = {
        p: PatternFill(start_color=c, end_color=c, fill_type='solid')
        for p, c in PRIORITY_COLORS.items()
    }

    # === 写入表头 ===
    for col, h in enumerate(V2_HEADERS, 1):
        cell = ws.cell(row=1, column=col, value=h)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = header_alignment
        cell.border = thin_border

    # === 写入数据行 ===
    # expanded_rows 是已展开的完全数据（含空行填充），直接逐行写入
    for row_idx, row_data in enumerate(expanded_rows, 2):  # 从第 2 行开始
        for col_idx, val in enumerate(row_data, 1):
            safe_val = _sanitize_excel_value(val)
            cell = ws.cell(row=row_idx, column=col_idx, value=safe_val)
            cell.font = cell_font
            cell.alignment = cell_alignment
            cell.border = thin_border

        # 优先级颜色：仅在首行（有完整数据的行）应用
        # 通过检查 id 字段是否非空来判断是否为该用例的首行
        first_val = row_data[0]  # id 字段
        if first_val:
            priority = row_data[FIELD_IDX['priority']]
            if priority in priority_fills:
                ws.cell(row=row_idx, column=FIELD_IDX['priority'] + 1).fill = priority_fills[priority]

    # === 合并单元格 ===
    for start_row, row_count, case in case_groups:
        if row_count <= 1:
            continue
        excel_start = start_row + 2  # +2：1-indexed + 表头行
        excel_end = excel_start + row_count - 1
        for col_idx in MERGE_COL_INDICES:
            # col_idx 0-based → excel column 1-based
            excel_col = col_idx + 1
            col_letter = get_column_letter(excel_col)
            merge_range = f"{col_letter}{excel_start}:{col_letter}{excel_end}"
            ws.merge_cells(merge_range)
            # 合并后只保留左上角的值（已在第 2 步写入时填充），
            # 但合并后左上角单元格的边框和格式需重新应用
            cell = ws.cell(row=excel_start, column=excel_col)
            cell.font = cell_font
            cell.alignment = cell_alignment
            cell.border = thin_border

    # === 设置列宽 ===
    widths = _calculate_column_widths_v2(expanded_rows, V2_HEADERS)
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    # === 设置行高 ===
    for row_idx, row_data in enumerate(expanded_rows, 2):
        max_lines = 0
        has_cjk_flag = False
        for col_idx in range(len(row_data)):
            val = row_data[col_idx] or ''
            if val:
                lines = val.count('\n') + 1
                max_lines = max(max_lines, lines)
                if not has_cjk_flag:
                    has_cjk_flag = _has_cjk(val)
        line_height = 20 if has_cjk_flag else 15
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

    与 excel_generator.py 保持一致的去重逻辑，确保新旧版本输出一致。

    Args:
        all_cases: 测试用例列表，每个元素为 12 字段列表
        strategy: 去重保留策略

    Returns:
        tuple: (kept, duplicates, eliminated_features)
    """
    seen = {}
    duplicates = []
    kept = []
    prefix_counter = defaultdict(int)

    prefixes = []
    for case in all_cases:
        old_id = case[FIELD_IDX['id']] or ''
        match = ID_PATTERN.match(old_id)
        prefixes.append(match.group(1).rstrip('-') if match else 'GEN')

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
                prefix_counter[prefix] += 1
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
    """合并后自动验证（与旧版逻辑一致）"""
    total = len(test_cases)
    if total == 0:
        return {'passed': False, 'issues': ['没有测试用例可验证']}

    issues = []
    warnings = []

    field_issues = []
    for case in test_cases:
        case_dict = _to_case_dict(case)
        module_full = case_dict['module'] or ''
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
        f"# {requirement_name or '测试用例'} - 测试说明书（新版）",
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
    """构建统计信息章节"""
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
        "- 新版格式：每步骤独立一行，非步骤列跨行合并（参考模板样式）",
        "- 步骤与预期结果一一对应（STEP 模式）",
        "- 优先级定义：P0=核心流程/高风险，P1=主要功能，P2=边界/异常，P3=低频场景",
        "",
    ]

    if validation_result:
        issues = validation_result.get('issues', [])
        warnings = validation_result.get('warnings', [])
        if issues or warnings:
            lines.extend(["### 验证报告", "",])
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
    """从 AI 建议的 Markdown 文本中解析质量评分数据（同旧版逻辑）"""
    if not ai_suggestions or not ai_suggestions.strip():
        return {"total_score": "AI待评估", "grade": "N/A", "details": []}

    total_score = "AI待评估"
    grade = "N/A"

    score_section = _re.search(
        r'综合评分\s*[：:]\s*(.+)',
        ai_suggestions
    )
    if score_section:
        score_line = score_section.group(1)
        score_match = _re.search(r'(\d+\.?\d*)\s*分', score_line)
        if score_match:
            total_score = score_match.group(1)
        grade_match = _re.search(r'等级\s*[：:]\s*\*{0,2}\s*([A-F])\s*\*{0,2}', score_line)
        if grade_match:
            grade = grade_match.group(1)
        else:
            grade_match = _re.search(r'[（(]\s*\*{0,2}\s*([A-F])\s*\*{0,2}\s*[）)]', score_line)
            if grade_match:
                grade = grade_match.group(1)
            else:
                grade_match = _re.search(r'[，,]\s*\*{0,2}\s*([A-F])\s*\*{0,2}', score_line)
                if grade_match:
                    grade = grade_match.group(1)

    details = []
    section_match = _re.search(r'##\s*质量评分\s*\n(.*?)(?=\n##\s|\n*\Z)', ai_suggestions, _re.DOTALL)
    if section_match:
        section_text = section_match.group(1)
        table_rows = _re.findall(r'^\|\s*(.+?)\s*\|\s*(\d+\.?\d*)\s*/\s*(\d+)\s*\|\s*\d+\s*\|\s*(.*?)\s*\|', section_text, _re.MULTILINE)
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

    当未传入 ai_suggestions 时，生成可编辑模板占位符。
    AI 在脚本生成说明书后，直接编辑 `## AI 分析建议` 章节填充质量评估内容，
    无需再创建独立的 ai_suggestions.md 文件。
    """
    lines = ["## AI 分析建议", "",]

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
        if _re.search(r'^##\s*AI\s*分析建议\s*$', ai_suggestions, _re.MULTILINE):
            adjusted = _re.sub(r'^##\s*AI\s*分析建议\s*$', '', ai_suggestions, flags=_re.MULTILINE).strip()
            lines.append(adjusted)
        else:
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
    """生成测试说明书 Markdown 文件（标注新版）"""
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
# 新版合并管道
# ============================================================

def _run_v2_pipeline(all_cases, output_dir, requirement_name, ai_suggestions):
    """新版合并管道：去重→验证→展开→生成Excel→生成说明书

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

    logger.info("\n展开阶梯行...")
    expanded_rows = []
    case_groups = []  # [(start_row, row_count, case), ...]
    for case in deduped_cases:
        start_row = len(expanded_rows)
        rows = _split_steps(case)
        expanded_rows.extend(rows)
        case_groups.append((start_row, len(rows), case))
    logger.info(f"  [OK] 展开完成：{len(deduped_cases)} 条用例 → {len(expanded_rows)} 行数据")

    logger.info("生成 Excel 文件（新版阶梯式）...")
    safe_name = _re.sub(r'[\\/:*?"<>|]', '_', requirement_name) if requirement_name else 'Unnamed'
    if not safe_name or safe_name.strip('_') == '':
        safe_name = 'Unnamed'

    # 新版输出文件加 v2 后缀以区别于旧版
    output_path = os.path.join(output_dir, f"{safe_name}_测试用例集_v2.xlsx")
    try:
        _generate_excel_v2_file(expanded_rows, case_groups, output_path)
        logger.info(f"  [OK] 新版Excel生成成功: {os.path.basename(output_path)}")
    except (OSError, ValueError) as e:
        logger.error(f"  [FAIL] 新版Excel生成失败: {e}")
        return {'success': False, 'errors': [str(e)]}

    quality = parse_ai_quality_score(ai_suggestions)
    if quality.get('total_score') and quality['total_score'] != 'AI待评估':
        logger.info(f"  [SCORE] 质量评分: {quality['total_score']}分 (等级: {quality['grade']})")
    else:
        logger.info(f"  [SCORE] 质量评分: AI待评估 (等级: N/A)")

    guide_path = os.path.join(output_dir, f"{safe_name}_测试说明书_v2.md")
    try:
        result_meta = {
            'quality': quality,
            'total_before': total_before,
            'validation': validation_result,
        }
        guide_content = _generate_usage_guide(deduped_cases, output_path, requirement_name, ai_suggestions, result_meta)
        with open(guide_path, 'w', encoding='utf-8') as f:
            f.write(guide_content)
        logger.info(f"  [OK] 新版测试说明书生成成功: {os.path.basename(guide_path)}")
    except OSError as e:
        logger.error(f"  [FAIL] 新版测试说明书生成失败: {e}")
        guide_path = None

    dup_info = f", 去重 {len(removed_info)} 组" if removed_info else ""
    valid_info = f"[OK] 通过" if validation_result['passed'] else f"[WARN] {len(validation_result['issues'])} 个问题"
    logger.info(f"\n[OK] 新版合并完成：{total_before}->{total_after} 条用例{dup_info}，后验证 {valid_info}")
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

def generate_excel_v2(modules_data_dir: str, output_dir: str | None = None, requirement_name: str = "测试用例", ai_suggestions: str = "") -> dict[str, Any]:
    """合并 modules_data 目录下所有 JSON 文件，生成新版阶梯式 Excel

    Args:
        modules_data_dir: modules_data 目录路径
        output_dir: 输出目录（默认使用 modules_data_dir 的父目录）
        requirement_name: 需求名称（用于文件名）
        ai_suggestions: AI 对测试用例的分析建议（可选）

    Returns:
        dict: 生成结果
    """
    logger.info("=" * 70)
    logger.info("[PACK] Web 测试用例模块数据合并（新版阶梯式）")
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

    return _run_v2_pipeline(all_cases, output_dir, requirement_name, ai_suggestions)


# ============================================================
# CLI 入口
# ============================================================

def main():
    """CLI 入口：合并 modules_data 目录生成新版阶梯式 Excel"""
    import argparse

    parser = argparse.ArgumentParser(
        description='Web 测试用例 Excel 生成器（新版阶梯式）- 合并 modules_data 目录',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""使用方式:
  python excel_generator_v2.py -m outputs/web-test-case-generator/test_cases/modules_data -o outputs/web-test-case-generator/test_cases -n "购物车"

  # 带 AI 建议文件
  python excel_generator_v2.py -m outputs/web-test-case-generator/test_cases/modules_data -o outputs/web-test-case-generator/test_cases -n "购物车" -af outputs/web-test-case-generator/test_cases/ai_suggestions.md"""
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
    result = generate_excel_v2(
        modules_data_dir=args.modules_dir,
        output_dir=args.output_dir,
        requirement_name=args.requirement_name,
        ai_suggestions=args.ai_suggestions,
    )

    if result.get('success'):
        logger.info(f"\n[OK] 新版合并成功！输出文件：{result.get('output_path')}")
    else:
        logger.error(f"\n[FAIL] 新版合并失败：{result.get('errors', ['未知错误'])}")
        sys.exit(1)


if __name__ == "__main__":
    main()