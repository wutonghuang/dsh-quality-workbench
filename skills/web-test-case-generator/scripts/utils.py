"""web-test-case-generator 公共工具函数"""

from __future__ import annotations

import json
import logging
import os
import re as _re
from typing import Any
import sys

# 控制台编码兜底：Windows 的 GBK 管道下直接打印 ✅/❌ 会 UnicodeEncodeError，整篇输出丢失
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# 日志配置
logger = logging.getLogger('web-test-case-generator')
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter('%(asctime)s [%(levelname)s] %(message)s', '%H:%M:%S'))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)


def set_log_level(level: int) -> None:
    """设置日志级别（如 logging.DEBUG, logging.INFO, logging.WARNING, logging.ERROR）"""
    logger.setLevel(level)


# ============================================================
# 常量定义
# ============================================================

# 字段列表（单一数据源，所有脚本引用此定义）
FIELD_KEYS = ['id', 'name', 'module', 'tags', 'precondition', 'steps', 'expected',
              'mode', 'remark', 'status', 'owner', 'priority']

FIELD_IDX = {key: idx for idx, key in enumerate(FIELD_KEYS)}

PRIORITY_COLORS = {
    'P0': 'FFC7CE', 'P1': 'FFE699', 'P2': 'D9E1F2', 'P3': 'E2EFDA',
}

# 用例编号正则（与 excel_generator.py 共享，确保验证规则统一）
ID_PATTERN = _re.compile(r'^TC-WEB-(.+)-(\d+)$')

# 必填字段（全部 12 个字段均为必填，用于验证）
REQUIRED_FIELDS = {'id', 'name', 'module', 'tags', 'precondition', 'steps', 'expected', 'mode', 'remark', 'status', 'owner', 'priority'}

# 值可为空的必填字段（字段必须存在，但允许值为空字符串）
FIELDS_ALLOW_EMPTY = frozenset({'tags', 'remark', 'owner'})

# 默认值（脚本兜底填充字段：当 JSON 中缺失时自动填充）
# 注意：precondition 是必填字段，不应放在 DEFAULT_FIELDS 中
# 如果 JSON 中缺失 precondition，应报 WARNING 而非静默填充
DEFAULT_FIELDS = {
    'mode': 'STEP',
    'status': 'Prepare',
    'owner': '',
    'remark': '',
}

# 有效枚举值（模块级常量，避免每次调用函数时重复创建）
VALID_PRIORITIES = frozenset({'P0', 'P1', 'P2', 'P3'})
VALID_MODES = frozenset({'STEP', 'TEXT'})
VALID_STATUSES = frozenset({'Prepare'})

# 常见错误字段名 → 正确字段名 映射（用于检测并提示 AI 修正）
COMMON_WRONG_FIELDS = {
    'title': 'name',       # 最常见错误
    'type': None,          # 多余字段，应删除
    'level': 'priority',   # 误用字段名
    'description': None,   # 多余字段
    'category': None,      # 多余字段
    'createTime': None,    # 多余字段
    'updateTime': None,    # 多余字段
    'testType': None,      # 多余字段
    'platform': None,      # 多余字段
    'version': None,       # 多余字段
    'author': None,        # 多余字段
}


# ============================================================
# CJK 字符宽度计算（供 Excel 列宽和行高计算共用）
# ============================================================

def _is_cjk_char(c: str) -> bool:
    """判断单个字符是否为 CJK 字符（O(1) 单字符判断，避免 O(n²) 性能陷阱）

    覆盖范围：基本 CJK 统一表意文字、扩展 A 区、兼容表意文字、CJK 标点符号、半角/全角形式。
    """
    cp = ord(c)
    return (
        (0x4E00 <= cp <= 0x9FFF) or     # CJK 统一表意文字（基本区）
        (0x3400 <= cp <= 0x4DBF) or     # CJK 统一表意文字（扩展 A 区）
        (0xF900 <= cp <= 0xFAFF) or     # CJK 兼容表意文字
        (0x3000 <= cp <= 0x303F) or     # CJK 标点符号
        (0xFF00 <= cp <= 0xFFEF)        # 半角和全角形式
    )


def _has_cjk(text: str | None) -> bool:
    """检测文本是否包含 CJK 字符（供列宽和行高计算共用）"""
    if not text:
        return False
    for c in str(text):
        if _is_cjk_char(c):
            return True
    return False


def _calculate_char_width(text: str | None) -> int:
    """快速计算字符串显示宽度（避免 regex 开销）"""
    if not text:
        return 0
    text_str = str(text)
    cjk_count = sum(1 for c in text_str if _is_cjk_char(c))
    ascii_count = len(text_str) - cjk_count
    return int(cjk_count * 1.5 + ascii_count)

# Windows 文件名非法字符正则（< > : " / \ | ? *）
_FILENAME_ILLEGAL_RE = _re.compile(r'[<>:\"/\\|?*]')


def sanitize_filename(name: str) -> str:
    """将功能点名称转为安全文件名（替换 Windows 非法字符为下划线）"""
    return _FILENAME_ILLEGAL_RE.sub('_', name).strip() or 'unnamed'


# ============================================================
# 用例数据工具函数
# ============================================================

def normalize_case(case: dict | list) -> tuple[dict | None, str | None]:
    """将用例统一为 dict 格式，自动填充默认值

    Args:
        case: 用例数据，支持 dict 或 list（12字段列表）格式

    Returns:
        tuple: (normalized_dict, error_message)
            - 成功时 error_message 为 None
            - 失败时 normalized_dict 为 None
    """
    # list 格式 → dict 格式
    if isinstance(case, list):
        case_dict = {}
        for i, key in enumerate(FIELD_KEYS):
            if i < len(case):
                case_dict[key] = str(case[i]) if case[i] is not None else ''
            else:
                case_dict[key] = ''
        # 确保输出始终有 len(FIELD_KEYS) 个字段
        case = case_dict
    elif not isinstance(case, dict):
        return None, "用例格式错误：非对象/数组类型"

    # 自动填充默认字段
    for field, default_val in DEFAULT_FIELDS.items():
        if field not in case or case.get(field) is None or case.get(field) == '':
            case[field] = default_val

    return case, None


def validate_case(case: dict, module_name: str = "", strict_mode: bool = False) -> list[str]:
    """验证单条用例的必填字段和格式

    Args:
        case: 用例 dict
        module_name: 功能点名称（用于错误提示）
        strict_mode: 严格模式（默认 False）
            - False: 跳过有默认值的字段（mode/status/owner/remark），由 normalize_case 自动填充
            - True: 检查所有字段（含 mode/status/owner/remark），确保 AI 显式写入

    Returns:
        list: 问题列表，空列表表示无问题
    """
    issues = []
    case_id = case.get('id', '未知ID')

    # 检查必填字段
    for field in REQUIRED_FIELDS:
        if not strict_mode and field in DEFAULT_FIELDS:
            continue  # 有默认值的字段由 normalize_case 兜底，不报 WARNING
        if field not in case:
            issues.append(f"[{module_name}] {case_id} 缺少必填字段: {field}")
        elif case.get(field) is None:
            issues.append(f"[{module_name}] {case_id} 必填字段值为空: {field}")
        elif field not in FIELDS_ALLOW_EMPTY and str(case.get(field, '')).strip() == '':
            issues.append(f"[{module_name}] {case_id} 必填字段值为空: {field}")

    # 检查编号格式
    if case_id and not ID_PATTERN.match(case_id):
        issues.append(f"[{module_name}] {case_id} 编号格式异常：应以 TC-WEB-{{功能点名称}}-{{序号}} 格式")

    # 检查步骤与预期行数对齐（仅 STEP 模式）
    mode = (case.get('mode') or 'STEP').strip().upper()
    steps = (case.get('steps') or '').strip()
    expected = (case.get('expected') or '').strip()
    if mode == 'STEP' and steps and expected:
        step_lines = steps.count('\n') + 1
        exp_lines = expected.count('\n') + 1
        if step_lines != exp_lines:
            issues.append(f"[{module_name}] {case_id} 步骤与预期行数不对应：步骤 {step_lines} 行 vs 预期 {exp_lines} 行")

    return issues


# ============================================================
# JSON 数据读写
# ============================================================

def load_test_cases_from_json(json_path: str) -> list[list[str]] | None:
    """从 JSON 文件加载测试用例数据

    Args:
        json_path: JSON 文件路径

    Returns:
        list: 测试用例列表，每个用例为包含12个字段的列表
    """
    if not os.path.exists(json_path):
        logger.error(f"JSON 文件不存在：{json_path}")
        return None

    try:
        with open(json_path, 'r', encoding='utf-8') as f:
            data = json.load(f)
    except Exception as e:
        logger.error(f"加载 JSON 失败：{e}")
        return None

    if not isinstance(data, list):
        logger.error("JSON 数据格式错误：应为纯数组 [{...}]，旧版键值对象 {\"功能点\": [...]} 格式已废弃，请使用纯数组格式")
        return None

    test_cases = []
    for i, item in enumerate(data):
        if not isinstance(item, dict):
            logger.warning(f"第{i+1}条数据格式错误：应为对象")
            continue
        # 检查缺失的必填字段（排除有默认值的字段，加载时会自动填充）
        missing = [k for k in REQUIRED_FIELDS if k not in item]
        missing_content = [k for k in REQUIRED_FIELDS
                          if k in item and k not in DEFAULT_FIELDS and k not in FIELDS_ALLOW_EMPTY
                          and not str(item.get(k, '')).strip()]
        if missing:
            logger.warning(f"JSON 数据缺失必填字段 {missing}：{item.get('id', f'第{i+1}条')}")
        if missing_content:
            logger.warning(f"JSON 数据必填字段值为空 {missing_content}：{item.get('id', f'第{i+1}条')}")

        # 字段值格式校验与自动纠正
        priority = str(item.get('priority', '')).strip()
        if priority and priority.upper() in VALID_PRIORITIES:
            if priority != priority.upper():
                item['priority'] = priority.upper()
                priority = priority.upper()
        if priority and priority not in VALID_PRIORITIES:
            logger.warning(f"priority 字段值异常 '{priority}'（应为 P0/P1/P2/P3）：{item.get('id', f'第{i+1}条')}")

        mode = str(item.get('mode', '')).strip()
        if mode and mode.upper() in VALID_MODES:
            if mode != mode.upper():
                item['mode'] = mode.upper()
                mode = mode.upper()
        if mode and mode not in VALID_MODES:
            logger.warning(f"mode 字段值异常 '{mode}'（应为 STEP/TEXT）：{item.get('id', f'第{i+1}条')}")

        status = str(item.get('status', '')).strip()
        if status and status not in VALID_STATUSES:
            logger.warning(f"status 字段值异常 '{status}'（应为 Prepare，常见错误值 Draft/Ready/待评审）：{item.get('id', f'第{i+1}条')}")

        # 检测多余字段（不在 12 字段白名单中的 key）
        extra_keys = [k for k in item.keys() if k not in FIELD_IDX]
        if extra_keys:
            correction_hints = []
            for ek in extra_keys:
                if ek in COMMON_WRONG_FIELDS:
                    if COMMON_WRONG_FIELDS[ek]:
                        correction_hints.append(f"'{ek}'→应为'{COMMON_WRONG_FIELDS[ek]}'")
                    else:
                        correction_hints.append(f"'{ek}'→应删除（多余字段）")
                else:
                    correction_hints.append(f"'{ek}'→不在12字段白名单中")
            logger.warning(f"JSON 包含非标准字段 {extra_keys}：{item.get('id', f'第{i+1}条')}（{'; '.join(correction_hints)}）")

        # 应用 normalize_case 自动填充缺失字段的默认值（mode/status/owner/remark）
        normalized_item, _ = normalize_case(item)
        # 对 steps 和 expected 数组字段：若为 list 类型，用 '\n' 拼接为多行文本
        # 避免 str([...]) 将列表转为 Python 字面量导致阶梯式分行失败
        for array_field in ('steps', 'expected'):
            val = normalized_item.get(array_field)
            if isinstance(val, list):
                normalized_item[array_field] = '\n'.join(str(s) for s in val)
        row = [str(normalized_item.get(k, '')) if normalized_item.get(k) is not None else '' for k in FIELD_KEYS]
        test_cases.append(row)

    return test_cases


def save_test_cases_to_json(test_cases: list[dict | list], json_path: str, validate: bool = True, strict_mode: bool = False) -> None:
    """将测试用例保存为 JSON 文件（写入前自动校验）

    Args:
        test_cases: 测试用例列表，支持两种格式：
            - dict 格式：{"id":"...","name":"...","module":"...", ...}
            - list 格式：["id","name","module", ...]（12字段列表）
        json_path: 输出 JSON 文件路径
        validate: 是否在写入前执行校验（默认 True）
        strict_mode: 是否启用严格模式，检查所有12个字段均显式写入（默认 False）

    Raises:
        ValueError: 当 validate=True 且存在校验失败时抛出，阻止写入
    """
    data = []
    for case in test_cases:
        if isinstance(case, dict):
            # dict 格式：直接使用
            item = {k: str(case.get(k, '')) if case.get(k) is not None else '' for k in FIELD_KEYS}
        else:
            # list 格式：按索引映射
            item = {}
            for i, key in enumerate(FIELD_KEYS):
                if i < len(case):
                    item[key] = case[i]
                else:
                    item[key] = ''
        data.append(item)

    # 写入前校验（阻止有问题的用例写入）
    if validate:
        all_issues = []
        for i, case in enumerate(test_cases):
            # 用填充后的 item 校验字段值有效性（格式、内容）
            item = data[i]
            issues = validate_case(item, item.get('module', ''), strict_mode=False)
            if strict_mode:
                # strict_mode：检查原始输入是否显式写入全部12个字段
                # 从原始输入中获取字段集合（填充默认值前）
                if isinstance(case, dict):
                    raw_keys = set(case.keys())
                else:
                    raw_keys = set()
                    for j, key in enumerate(FIELD_KEYS):
                        if j < len(case):
                            raw_keys.add(key)
                for field in FIELD_KEYS:
                    if field not in raw_keys:
                        issues.append(f"[{item.get('module', '')}] {item.get('id', '未知ID')} 缺少字段: {field}")
            if issues:
                all_issues.extend(issues)
        if all_issues:
            error_msg = f"写入前校验失败（{len(all_issues)} 个问题），已阻止写入：\n" + "\n".join(all_issues)
            logger.error(error_msg)
            raise ValueError(error_msg)

    os.makedirs(os.path.dirname(json_path) or '.', exist_ok=True)
    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    logger.info(f"JSON 保存成功：{json_path} ({len(test_cases)} 条)")
