"""XMind需求文档解析工具

提供统一的 XMind 树遍历器，消除递归函数重复。
"""

import json
import os
from datetime import datetime

from utils import logger

# XMind 树遍历最大迭代次数（模块级常量，防止循环引用等异常情况）
_MAX_ITERATIONS = 100000

# 文件大小阈值（MB），用于预估解析耗时
_LARGE_FILE_THRESHOLD_MB = 5   # >5MB: 大文件，预计 30-60 秒
_MEDIUM_FILE_THRESHOLD_MB = 1  # >1MB: 中等文件，预计 10-30 秒

_xmindparser_available = False


def _ensure_xmindparser():
    """惰性检查 xmindparser 是否可用（仅在需要解析 .xmind 文件时调用）"""
    global _xmindparser_available
    if _xmindparser_available:
        return
    try:
        global xmindparser
        import xmindparser
        _xmindparser_available = True
    except ImportError:
        raise ImportError("缺少依赖库 xmindparser，请运行: pip install xmindparser")


# ============================================================
# 统一的 XMind 树遍历器
# ============================================================

def _walk_xmind_tree(content, on_leaf=None, on_branch=None, level=0, parent_title=""):
    """统一的 XMind 树遍历器（迭代实现）

    使用显式栈进行深度优先遍历，避免深层嵌套时的递归栈溢出风险。
    遍历顺序与递归 DFS 一致。

    Args:
        content: XMind 解析后的内容（list 或 dict）
        on_leaf: 叶子节点回调，签名 (title, note, level, parent_title) -> Any
        on_branch: 分支节点回调，签名 (title, note, level, parent_title, children_count) -> Any
        level: 当前层级（初始值为 0）
        parent_title: 父节点标题

    Returns:
        list: 所有回调返回值的列表

    Raises:
        RuntimeError: 当迭代次数超过安全限制（默认 100000 次）时抛出
    """
    results = []
    stack = [(content, level, parent_title)]
    iterations = 0

    while stack:
        iterations += 1
        if iterations > _MAX_ITERATIONS:
            raise RuntimeError(f"XMind 树遍历迭代次数超过安全限制 {_MAX_ITERATIONS}，可能存在循环引用或异常嵌套")

        node, lvl, pt = stack.pop()

        if node is None:
            continue
        elif isinstance(node, list):
            # 子节点逆序入栈，保证出栈顺序与原顺序一致
            for item in reversed(node):
                stack.append((item, lvl, pt))
        elif isinstance(node, dict):
            if 'topic' in node:
                # 画布包装层：解包 topic 继续处理
                stack.append((node['topic'], lvl, pt))
            else:
                title = node.get('title') or '未命名'
                note = node.get('note', '')
                topics = node.get('topics', [])

                if topics:
                    # 分支节点：先调用回调，再将子节点逆序入栈
                    if on_branch:
                        result = on_branch(title, note, lvl, pt, len(topics))
                        if result is not None:
                            results.append(result)
                    for sub in reversed(topics):
                        stack.append((sub, lvl + 1, title))
                else:
                    # 叶子节点
                    if on_leaf:
                        result = on_leaf(title, note, lvl, pt)
                        if result is not None:
                            results.append(result)
        else:
            logger.warning(f"_walk_xmind_tree: 不支持的节点类型 {type(node).__name__}（level={lvl}, parent={pt}），已跳过")

    return results


# ============================================================
# 基于遍历器的统计函数
# ============================================================

def count_topics(content):
    """统计主题总数"""
    if not content:
        return 0
    count = [0]

    def _count(title, note, level, parent_title, children_count=None):
        count[0] += 1

    _walk_xmind_tree(content, on_leaf=_count, on_branch=_count)
    return count[0]


def get_max_depth(content):
    """获取最大深度"""
    max_depth = [0]

    def _depth(title, note, level, parent_title, children_count=None):
        max_depth[0] = max(max_depth[0], level + 1)

    _walk_xmind_tree(content, on_leaf=_depth, on_branch=_depth)
    return max_depth[0]


def extract_structure_info(content, max_display=None):
    """提取结构文本信息"""
    lines = []

    def _collect(title, note, level, parent_title, children_count=None):
        indent = "  " * level
        line = f"{indent}- {title}"
        if note:
            line += f" [备注: {note[:50]}{'...' if len(note) > 50 else ''}]"
        lines.append(line)

    _walk_xmind_tree(content, on_leaf=_collect, on_branch=_collect)

    if max_display is not None and len(lines) > max_display:
        remaining = len(lines) - max_display
        lines = lines[:max_display]
        lines.append(f"   ... (还有 {remaining} 个主题)")

    return lines


def extract_modules(content, min_depth=1, mode='leaf_only'):
    """从 XMind 内容中提取功能点列表

    Args:
        content: XMind 解析后的内容
        min_depth: 最小提取深度（从第几层开始提取，0=根节点，1=第一层子节点）
        mode: 提取模式
            - 'leaf_only': 仅叶子节点作为功能点（默认）
            - 'all_nodes': 所有节点（含分支节点）作为功能点

    Returns:
        tuple: (modules_dict, structure_tree)
            - modules_dict: {功能点名称: []}
            - structure_tree: [{title, depth, parent, note, has_children}, ...]
    """
    modules = {}
    structure_tree = []

    # 空值保护：content 为 None、空列表或空 dict 时直接返回
    if content is None or (isinstance(content, list) and len(content) == 0) or (isinstance(content, dict) and len(content) == 0):
        logger.warning("extract_modules: content 为空，返回空结果")
        return modules, structure_tree

    def _on_leaf(title, note, level, parent_title):
        if title and level >= min_depth:
            if title in modules:
                logger.warning(f"  [WARN] 叶子节点名称重复：「{title}」（父节点：「{parent_title}」与「{structure_tree[-1]['parent'] if structure_tree else '未知'}」），后者将覆盖前者。建议在 XMind 中使用不同的叶子节点名称。")
            modules[title] = []
        structure_tree.append({
            'title': title,
            'depth': level,
            'parent': parent_title,
            'note': note[:200] if note else '',
            'has_children': False,
        })

    def _on_branch(title, note, level, parent_title, children_count):
        if title and level >= min_depth and mode == 'all_nodes':
            if title in modules:
                logger.warning(f"  [WARN] 节点名称重复：「{title}」（父节点：「{parent_title}」），后者将覆盖前者。建议在 XMind 中使用不同的节点名称。")
            modules[title] = []
        structure_tree.append({
            'title': title,
            'depth': level,
            'parent': parent_title,
            'note': note[:200] if note else '',
            'has_children': True,
        })

    if isinstance(content, list) and len(content) > 0:
        if len(content) > 1:
            logger.warning(f"  [WARN] XMind 包含 {len(content)} 个画布，仅解析第一个画布，其余 {len(content)-1} 个画布的数据将被忽略。如需解析其他画布，请分别导出为独立的 .xmind 文件。")
        sheet = content[0]
        if isinstance(sheet, dict):
            topic = sheet.get('topic', {})
            if topic:  # 确保 topic 不为空
                _walk_xmind_tree(topic, on_leaf=_on_leaf, on_branch=_on_branch)
            else:
                logger.warning("extract_modules: 第一个画布中未找到 topic 节点")
    elif isinstance(content, dict):
        # 直接传入 dict 格式（非 list 包裹）
        _walk_xmind_tree(content, on_leaf=_on_leaf, on_branch=_on_branch)
    else:
        logger.warning(f"extract_modules: 不支持的 content 类型: {type(content).__name__}")

    # 按深度排序结构树
    structure_tree.sort(key=lambda x: (x['depth'], x['title']))

    return modules, structure_tree


# ============================================================
# 报告生成
# ============================================================

def generate_summary(content):
    """生成 XMind 分析报告摘要（单次遍历完成统计+结构收集）"""
    if content is None:
        return "XMind 文档为空，无法生成分析报告摘要"

    count = [0]
    max_d = [0]
    structure_lines = []

    def _collect(title, note, level, parent_title, children_count=None):
        count[0] += 1
        max_d[0] = max(max_d[0], level + 1)
        indent = "  " * level
        line = f"{indent}- {title}"
        if note:
            line += f" [备注: {note[:50]}{'...' if len(note) > 50 else ''}]"
        structure_lines.append(line)

    _walk_xmind_tree(content, on_leaf=_collect, on_branch=_collect)

    if len(structure_lines) > 50:
        remaining = len(structure_lines) - 50
        structure_lines = structure_lines[:50]
        structure_lines.append(f"   ... (还有 {remaining} 个主题)")

    lines = [
        "=" * 60,
        "XMind需求文档分析报告",
        "=" * 60,
        f"生成时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        "",
        "统计信息:",
        f"   - 主题总数: {count[0]}",
        f"   - 最大深度: {max_d[0]} 层",
        f"   - 画布数量: {len(content) if isinstance(content, list) else 1}",
        "",
        "文档结构:",
    ]
    lines.extend(structure_lines)
    lines.extend(["", "=" * 60])
    return "\n".join(lines)


# ============================================================
# 文件解析与保存
# ============================================================

def parse_xmind_file(xmind_path):
    """解析 XMind 文件"""
    if not os.path.exists(xmind_path):
        logger.error(f"文件不存在: {xmind_path}")
        return None
    if not xmind_path.lower().endswith('.xmind'):
        logger.error(f"文件格式错误：{xmind_path}，仅支持 .xmind 格式")
        return None
    _ensure_xmindparser()
    try:
        file_size_kb = os.path.getsize(xmind_path) / 1024
        file_size_mb = file_size_kb / 1024
        logger.info(f"正在解析: {xmind_path} ({file_size_kb:.2f} KB)")
        if file_size_mb > _LARGE_FILE_THRESHOLD_MB:
            logger.info(f"  [TIP] 文件较大 ({file_size_mb:.1f} MB)，解析可能需要 30-60 秒，请耐心等待...")
        elif file_size_mb > _MEDIUM_FILE_THRESHOLD_MB:
            logger.info(f"  [TIP] 文件较大 ({file_size_mb:.1f} MB)，解析可能需要 10-30 秒，请稍候...")
        content = xmindparser.xmind_to_dict(xmind_path)
        if not content:
            logger.warning("解析结果为空")
            return None
        logger.info(f"解析成功！画布数量: {len(content)}")
        return content
    except Exception as e:
        logger.error(f"解析失败: {e}")
        import traceback
        traceback.print_exc()
        return None


def save_results(content, xmind_path, output_dir=None, min_depth=1):
    """保存解析结果到文件

    Args:
        content: XMind 解析后的内容
        xmind_path: XMind 文件路径（必填）
        output_dir: 输出目录（默认: {EXEC_DIR}/outputs/web-test-case-generator/test_cases/）
        min_depth: 功能点提取的最小深度（默认 1，即从第 1 层子节点开始提取。根节点 level=0 始终被过滤）
    """
    if output_dir is None:
        output_dir = os.path.join(os.getcwd(), "outputs", "web-test-case-generator", "test_cases")
    os.makedirs(output_dir, exist_ok=True)
    logger.info(f"解析结果将保存到: {output_dir}")

    prefix = f"{os.path.splitext(os.path.basename(xmind_path))[0]}_"

    # 保存原始解析 JSON
    json_path = os.path.join(output_dir, f"{prefix}parsed_content.json")
    try:
        with open(json_path, 'w', encoding='utf-8') as f:
            json.dump(content, f, ensure_ascii=False, indent=2)
        logger.info(f"已保存: {json_path}")
    except (OSError, IOError) as e:
        logger.error(f"保存 JSON 文件失败: {json_path}，错误: {e}")

    # 保存结构摘要 TXT
    txt_path = os.path.join(output_dir, f"{prefix}structure_summary.txt")
    try:
        with open(txt_path, 'w', encoding='utf-8') as f:
            f.write(generate_summary(content))
        logger.info(f"已保存: {txt_path}")
    except (OSError, IOError) as e:
        logger.error(f"保存 TXT 文件失败: {txt_path}，错误: {e}")

    # 在结构摘要 TXT 末尾追加 AI 指引
    try:
        modules, structure_tree = extract_modules(content, min_depth=min_depth)
        ai_guide = (
            f"\n"
            f"{'=' * 60}\n"
            f"AI 使用指引\n"
            f"{'=' * 60}\n"
            f"功能点数量: {len(modules)}\n"
            f"结构树节点: {len(structure_tree)}\n"
            f"\n"
            f"功能点列表（来自 XMind 叶子节点，共 {len(modules)} 个）：\n"
        )
        # 按 XMind 原始顺序展示功能点
        for i, name in enumerate(modules.keys(), 1):
            ai_guide += f"  {i:3d}. {name}\n"
        ai_guide += (
            f"\n"
            f"AI 操作指引：\n"
            f"  1. 读取 _parsed_content.json 分析完整结构树\n"
            f"  2. 根据 SKILL.md 规则为每个功能点设计测试用例\n"
            f"  3. 按功能点逐个写入独立 JSON 文件到 modules_data/ 目录（格式：纯数组 [{...}]）\n"
            f"  4. 使用 excel_generator.py -m 参数合并生成 Excel\n"
            f"{'=' * 60}\n"
        )
        with open(txt_path, 'a', encoding='utf-8') as f:
            f.write(ai_guide)
        logger.info(f"已在 {txt_path} 末尾追加 AI 使用指引（{len(modules)} 个功能点）")
    except Exception as e:
        logger.warning(f"追加 AI 指引失败（不影响主结果）: {e}")

    return json_path, txt_path


def print_structure_tree(content, max_display=30):
    """打印 XMind 结构树到日志

    默认显示 30 行，避免日志过长。如需显示全部，传入 max_display=None。
    extract_structure_info 的默认值为 max_display=None（不限行数），此处显式
    传入 max_display=30 以控制日志输出长度。
    """
    logger.info("\nXMind文档结构:\n" + "-" * 60)
    structure_lines = extract_structure_info(content, max_display=max_display)
    for line in structure_lines:
        logger.info(line)
    logger.info("-" * 60)


# ============================================================
# CLI 入口
# ============================================================

def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(
        description='XMind需求文档解析工具',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""使用方式:
  # 解析 XMind 文件，结果保存到默认目录 (outputs/web-test-case-generator/test_cases/)
  python parse_xmind.py 需求文档.xmind

  # 解析 XMind 文件，结果保存到指定目录
  python parse_xmind.py 需求文档.xmind --output-dir outputs/web-test-case-generator/test_cases

  # 解析 XMind 文件，结果保存到指定目录（短参数）
  python parse_xmind.py 需求文档.xmind -o outputs/web-test-case-generator/test_cases"""
    )
    parser.add_argument('xmind_path', help='XMind文件路径')
    parser.add_argument('--output-dir', '-o', default=None,
                        help='输出目录（默认: {EXEC_DIR}/outputs/web-test-case-generator/test_cases/）')
    parser.add_argument('--min-depth', '-d', type=int, default=1,
                        help='功能点提取的最小深度（默认 1，即从第 1 层子节点开始提取。根节点 level=0 始终被过滤）')
    args = parser.parse_args()

    logger.info("=" * 60 + "\nXMind需求文档解析工具\n" + "=" * 60)
    content = parse_xmind_file(args.xmind_path)
    if content is None:
        sys.exit(1)
    print_structure_tree(content)
    logger.info("\n正在保存解析结果...")
    save_results(content, args.xmind_path, output_dir=args.output_dir, min_depth=args.min_depth)
    logger.info("\n" + generate_summary(content))
    logger.info("\n解析完成！")


if __name__ == "__main__":
    main()
