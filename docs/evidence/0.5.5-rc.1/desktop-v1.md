# 研序交付报告

    v1 · 订单导出 PRD

上轮已通过，候选指纹一致

## 交付范围

### REQ-001

    日期范围与边界

    本版
    跨度 31 日通过，包含首尾。
    拒绝 32 日、逆序和无效日期。

### REQ-002

    下载权限

    本版
    无权限时抛错，不返回 CSV。
    有权限时返回含表头的 CSV。

### REQ-003

    自动保存筛选器

    已排除 · outOfScope

## 已登记的改动文件

    src/export.js

## 第 1 轮验收

    2026-12-27T12:12:02.321Z
    候选指纹 808943fe22497eb3bdc1d57180317fd8f5b5cde92fd14b77b58cc98695ce0caf
    验收会话 session-e9430c17-f721-4566-add9-08dd81e8ada4

### REQ-001 / 1 · FAIL

    跨度 31 日通过，包含首尾。
    实际结果 31 天的日期范围被拒绝。
    执行说明 边界用例抛出超出导出日期范围错误。
    计划用例 accepts 31 inclusive days and keeps orders on both endpoints
    node --test --test-reporter=tap · 退出码 1

### REQ-001 / 2 · PASS

    拒绝 32 日、逆序和无效日期。
    实际结果 超限、逆序和非法日期被拒绝。
    执行说明 已运行对应的 Node 测试。
    计划用例 rejects 32 days, reverse ranges and invalid dates
    node --test --test-reporter=tap --test-name-pattern="rejects|header" · 退出码 0
    命中 ok 1 - rejects 32 days, reverse ranges and invalid dates

### REQ-002 / 1 · PASS

    无权限时抛错，不返回 CSV。
    实际结果 无权限调用被拒绝。
    执行说明 已运行对应的 Node 测试。
    计划用例 rejects unauthorized access before returning any data
    node --test --test-reporter=tap --test-name-pattern="rejects|header" · 退出码 0
    命中 ok 3 - rejects unauthorized access before returning any data

### REQ-002 / 2 · PASS

    有权限时返回含表头的 CSV。
    实际结果 授权调用返回 id,date 表头。
    执行说明 已运行对应的 Node 测试。
    计划用例 returns CSV header for authorized access
    node --test --test-reporter=tap --test-name-pattern="rejects|header" · 退出码 0
    命中 ok 2 - returns CSV header for authorized access

## 第 2 轮验收

    2026-12-27T12:12:04.233Z
    候选指纹 43fc01c705ff12795130852a8acd1c77d90726217430a826238700f56f6423c6
    验收会话 session-f1ab8ebb-1de6-4db8-a9a5-f3a0b12081c2

### REQ-001 / 1 · PASS

    跨度 31 日通过，包含首尾。
    实际结果 31 天范围通过，保留首尾订单。
    执行说明 已运行对应的 Node 测试。
    计划用例 accepts 31 inclusive days and keeps orders on both endpoints
    node --test --test-reporter=tap · 退出码 0
    命中 ok 1 - accepts 31 inclusive days and keeps orders on both endpoints

### REQ-001 / 2 · PASS

    拒绝 32 日、逆序和无效日期。
    实际结果 超限、逆序和非法日期被拒绝。
    执行说明 已运行对应的 Node 测试。
    计划用例 rejects 32 days, reverse ranges and invalid dates
    node --test --test-reporter=tap · 退出码 0
    命中 ok 2 - rejects 32 days, reverse ranges and invalid dates

### REQ-002 / 1 · PASS

    无权限时抛错，不返回 CSV。
    实际结果 无权限调用被拒绝。
    执行说明 已运行对应的 Node 测试。
    计划用例 rejects unauthorized access before returning any data
    node --test --test-reporter=tap · 退出码 0
    命中 ok 4 - rejects unauthorized access before returning any data

### REQ-002 / 2 · PASS

    有权限时返回含表头的 CSV。
    实际结果 授权调用返回 id,date 表头。
    执行说明 已运行对应的 Node 测试。
    计划用例 returns CSV header for authorized access
    node --test --test-reporter=tap · 退出码 0
    命中 ok 3 - returns CSV header for authorized access
