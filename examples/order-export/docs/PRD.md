<!-- yansu:prd-version v1 -->
# 订单 CSV 导出

## REQ-001 日期范围与边界

- 状态：APPROVED
- 来源：requirements/export-rules.md 第 3–5 行
- 验收标准：开始和结束日期均包含。跨度 31 日通过，32 日、逆序和无效日期被拒绝。

## REQ-002 下载权限

- 状态：APPROVED
- 来源：requirements/download-policy.md 第 3 行
- 风险：需设计确认
- 验收标准：缺少导出权限时拒绝执行，不生成 CSV。通过权限检查时返回包含表头的 CSV。
