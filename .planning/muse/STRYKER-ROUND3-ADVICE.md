# STRYKER-ROUND3-ADVICE（2026-12-29 晚，verify 07f490431 + contract 现行报告解析）

## 现状

| 模块 | 分数 | killed+timeout | survived | no cov | 距 80 还差杀 |
|---|---|---|---|---|---|
| loop | 84.17 | 1026 | 181 | 12 | 已过线，停补 |
| contract | 75.65 | 938 | 275 | 27 | ~54 |
| verify | 73.27 | 732 | 198 | 69 | ~68 |
| lane | 40.39 | — | 801 | 433 | 审计先行，未动 |

增量衰减已确认：contract +147→+59→+20，verify +153→+61。第三轮不许盲补，按下面清单打。break 80 不变，不许排除变异类凑分。

## verify 剩余构成（198 survived + 69 no cov）

按变异类型：ConditionalExpression 54、StringLiteral 43、LogicalOperator 20、MethodExpression 14、BooleanLiteral 12、Regex 12、ArrayDeclaration 11。
按函数：restoreFromSnapshotDir 44、runSingleVerifyCommandAsync 40、auditWriteRoleRound 40、runVerifyCommandsAsync 24、scopedRevertFiles 23、runVerifyCommands 18、revertWriteRoleGuard 17、prepareWriteRoleGuard 17、detectPublicApiChanges 11。

不可达先标注、不追：L150-152 win32 taskkill 分支约 15 个（Mac 上平台不可达）、文件头 __esModule 样板 5 个。扣掉后可打约 247 个，要杀 68，可达。

### verify 第三轮清单（按性价比）

1. restoreFromSnapshotDir manifest 校验表（L680 x9、L692 x6）：relPath 非 string、key 非 string、key 15/16/17 位、key 含大写/非 hex、hash 非 string、hash 63/64/65 位、hash 非 hex，每例断言 ok:false + restored 为空 + 目标文件未被动。
2. restore 回滚路径（L719/L726/L737/L741 共约 12）：existed=true 且 prevBuf=null、existed=false 且目标存在/不存在、回滚中途失败后已恢复文件被还原、rollbackErrors 非空时错误信息含路径与原因（L746/L749/L751）。
3. detectPublicApiChanges 导出正则（L607 x6、L658 x3）：export default / export * / export { / export declare / export abstract / export async function / 非导出行改动不报、+行与 -行各一例。
4. auditWriteRoleRound / scopedRevertFiles 边界（L348 x4、L450 x3、L551 x4、L597 x4）：snapshotDir 恰等于 repo 根、relSnap='..'、'../x'、committed 与 staged 各一例、dir 恰等于 root 时循环不进、diff/status 任一非 0 时 probeErrors 内容逐字断言（L448/L458/L434 no cov）。
5. runVerifyCommandsAsync / runSingleVerifyCommandAsync（L82 x3、L92、L306-307）：stderr 空回退 error.message、status=null 时 sig='exit-err'、超时 sig='timeout'、stdout/stderr 缺失回退空串，findings 字段逐字断言不许只断言 ok。

## contract 剩余构成（275 survived + 27 no cov）

按变异类型：Regex 89（占 survived 32%）、ConditionalExpression 67、StringLiteral 40、LogicalOperator 22、EqualityOperator 14、MethodExpression 14。
按函数：hasExplicitPassMarker 60、parsePlanIssuesToFindings 60、parseCurrentReviewFindings 24、codeAliasCompatible 23、openFindingToNormalized 23、其余分散。两个函数占 40%，先打它们。

### contract 第四轮清单（verify 过线后再动，一轮一模块）

1. hasExplicitPassMarker 否定词表（L754 x19）：NOT PASSED / NOT YET PASSED / NOT CLEAN / NOT YET CLEAN / NEVER PASSED / FAILED / FAILING / BLOCKER REMAIN / BLOCKERS REMAIN / ISSUE REMAIN / ISSUES REMAIN / STILL FAILING 等每个 alternative 一例，断言 explicitPass=false；正例 PASSED/CLEAN/LGTM/NO ISSUES/0 ISSUES 各一例断言 true。L755 CRITICAL:/BLOCKER: 前缀、L756 PASSED?/CLEAN?/LGTM? 问句各一例。
2. heading 与引用围栏（L768 x3、L769 x8、L772 x6、L773 x7、L778 x3）：status: passed/clean 大小写与句号、## Result（plan-check）vs ## Summary（默认）互换不认、标题下一行才算、引号行（" ' `）夹住的 PASSED 不认、heading 后无 pass 行不认。
3. parsePlanIssuesToFindings 字段表（L635-670、L677-709）：severity/level 回退、缺 severity 时 drifted+reason 逐字、BLOCKER/WARNING/INFO 前缀映射、WR/IN id 配 BLOCKER 时 driftFields 含 severity、preDowngradeSeverity 三条件各一例、dimension 缺省 'plan-check'、title 有/无、## Issues 段内外、- 列表与 kv 行、引号包裹值去引号、[BLOCKER] bracketed 形式大小写。
4. codeAliasCompatible / meaningfulTokens（L272 STOPWORDS x11、L281 x4、L287 x9、L289 x5）：停用词逐个验证不计入 token、词长 2 vs 3、sourceKind 非 code 直接不兼容、evidenceLine 有/无/相等/不等组合。
5. openFindingToNormalized（L360 x4、L378、L381 x6、L400）：缺 severity/drifted 时 severity='critical' 且 driftFields=['severity']、### CR-1/BL-2/WR-3/IN-4 标题正则正反例、text 回退 title。

## 顺序与判定

verify 第三轮（清单 1-5）→ Mac 重跑，killed+timeout ≥800 过线；增量 <40 停下来报原因。过线后 contract 第四轮（清单 1-5）→ Mac 重跑，≥992 过线。lane 仍审计先行，不在本轮。push 报 hash，Windows 只跑 node --test，Stryker 只在 Mac。

## verify 第四轮小清单（c00059455 后，78.38，差约 17）

注意：L680（x9）与 L692（x6）manifest 校验变异体一轮后一个没少——非法 entry 在下游照样失败，ok:false 断言区分不出校验有没有生效，属被下游掩盖。要杀须构造「其余全合法、只有该字段非法且 .bak/hash 齐全」的 entry 并断言具体失败原因；做不到就标注掩盖，不许再声称已覆盖。

小清单（目标杀 30，够过线留余量）：
1. parsePorcelainZPaths L316 x3：entry 为空、长度 3、长度恰 4 三例，断言解析结果逐项。
2. normalizeRepoRelPath L237 x2：'./a/b' 与 'a/b'、'./' 本身，断言返回值逐字。
3. truncateText L34 x2：非 string 输入、带首尾空白 string，断言返回值。
4. detectPublicApiChanges L658 x3：只有 + 导出行、只有 - 导出行、无 +/- 前缀导出行，三例断言 hasExportChange 结果。
5. auditWriteRoleRound L450 x3 + L448 x3：diffExitCode=0 与非 0 两路，probeErrors 文案逐字（含 stderr trim 与缺失回退）。
6. revertWriteRoleGuard L597 x4 + L600 x3：diff status 非 0 / status exitCode 非 0 / 两者皆 0 三组合，断言返回值与是否执行 revert。
7. scopedRevertFiles L551 x4 + L578/L582：嵌套目录逐层删空目录到 root 为止、violationsOut 有/无两路断言 violations 内容。

## verify 第五轮微清单（c3b69df71 后，79.58，差约 5）

第四轮小清单目标 30 只杀 12：L551 x4、L450 x3、L658 x3 原封不动，说明那些测试仍被掩盖或断言不区分。第五轮换未打过的便宜点，目标杀 15：
1. normalizeRepoRelPath L236 x2：反斜杠路径 'a\\b\\c' 与首尾空白 ' a/b '，断言返回值逐字。
2. auditAndRestoreProtectedSnapshots L284/L288 x4：existed 且 content 非空被篡改→还原；existed 且 content=null；!existed 且文件新建→删除；!existed 且不存在→无动作。四组合断言文件最终状态。
3. parsePorcelainZPaths L326 x2：R 重命名与 C 复制各一例，断言解析出的新旧路径逐项。
4. prepareWriteRoleGuard L348 x2：snapshotDir 恰为 '..' 与 '../sib' 与仓内子目录，断言放行/拒跑结果区分。
5. scopedRevertFiles L534 + detectPublicApiChanges L631 x4：safePath=null（越界路径）各一例，断言 violations/返回逐字，不许只断言不抛错。
6. auditWriteRoleRound L462 x2：git status 失败时 tracked/untracked 回退空数组，断言返回值逐字段。

## contract 第五轮微清单（5d835ace3 后，79.76，差约 3）

注意：L769 heading 正则 x8、L772/L773 引号围栏 x6/x7 一轮后原封不动，又是断言不区分/被掩盖，不许再声称已覆盖。微清单换未打点，目标杀 15：
1. downgradeOneLevel L486 x4：critical/warning/info 三级各一例，断言降级结果逐字（warning→下一级、info 不再降）。
2. verifyPlanFindingEvidence L558 x4：缺 plan / 缺 requiredProperty / description 空白 / 三者齐全，四例断言返回逐字段。
3. parseCheckOutput L796/L809 x6（no cov）：空输出、无 pass marker 输出各一例，断言 {ok:true, findings:[], explicitPass:false} 逐字段。
4. trackFindingRecurrence L328 x3：idx 已 consumed / 未 consumed / 无匹配，三例断言 recurrence 计数。
5. openFindingToNormalized L378 x3：missingOrDrifted 真/假两路，断言 driftFields 恰为 ['severity'] 或 []。
