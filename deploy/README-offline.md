# 离线交付操作手册

## 构建并校验离线安装包

在可联网且能够构建 Docker 镜像的构建机上，从仓库根目录执行：

```bash
scripts/package-offline-release.sh 0.3.0 /absolute/path/dtv-release-0.3.0
```

请按目标服务器的 CPU 架构构建，或为 Docker Buildx 配置目标架构。安装包包含 Compose 文件、配置、全部 SQL 迁移、账号目录、账号初始化脚本、备份/恢复/迁移脚本、镜像归档和校验和文件。通过批准的离线渠道传输整个目录。若部署需要本地地图或模型资产，请另行附带已获许可的数据；本安装包不会生成或捆绑第三方数据集。

加载任何镜像前先校验传输文件：

```bash
cd /path/to/dtv-release-0.3.0
shasum -a 256 -c SHA256SUMS
shasum -a 256 -c images.sha256
```

## 首次离线安装

```bash
cd deploy
cp .env.example .env
# 设置现场生成的 POSTGRES_PASSWORD；经 HTTPS 访问时保留 DEMO_ENABLED=false 和 COOKIE_SECURE=true。
cp tianqing/sources.example.json tianqing/sources.json
# 接口地址和账号凭据仅保存在服务器；每个地区编辑自己的场景配置。
chmod 600 tianqing/sources.json
# API/Worker 容器以 node（UID/GID 1000）运行；Linux 主机只向该用户组授予读取权限：
sudo chgrp 1000 tianqing/sources.json && chmod 640 tianqing/sources.json
cd ..
docker load -i images.tar
DTV_VERSION=0.3.0 docker compose -f deploy/compose.yaml config --quiet
# 确保 deploy/auth 可由容器 UID 1000 写入，再创建首个管理员账号。
sudo chown 1000:1000 deploy/auth && sudo chmod 700 deploy/auth
read -s DTV_ACCOUNT_PASSWORD
printf '%s' "$DTV_ACCOUNT_PASSWORD" | DTV_VERSION=0.3.0 AUTH_USERS_FILE=/run/dtv-auth/users.json docker compose -f deploy/compose.yaml run --rm --no-deps -T core-api node scripts/create-account.mjs --id admin --tenant customer-a --role admin --scenes xian,taiyuan,chengdu --output /run/dtv-auth/users.json
unset DTV_ACCOUNT_PASSWORD
DTV_VERSION=0.3.0 docker compose -f deploy/compose.yaml up -d --no-build --pull never
```

服务器需预先安装 Docker Engine 和 Compose，镜像必须匹配目标 CPU 架构。本流程不安装软件包，也不从网络拉取镜像。应用自带的静态资源无需浏览器访问公网；配置的底图、地形或模型服务必须能从相应运行环境访问。

默认 Web 绑定 `127.0.0.1:8080`，用于接入服务器反向代理。只有在防火墙和上游 TLS 终止配置完成后，才设置 `WEB_BIND_ADDRESS=0.0.0.0` 和适用的 `WEB_PORT`。用户通过 HTTPS 访问时必须设置 `COOKIE_SECURE=true`。示例环境关闭演示登录并启用安全 Cookie；仅在隔离的本地评估环境中，才设置 `DEMO_ENABLED=true` 和 `COOKIE_SECURE=false`。接入天地图时，将浏览器端 Key 配置在 `deploy/.env` 的 `TDT_API_KEY` 中。已登录用户的地图通过 API 配置接口获取该 Key，并由浏览器直接请求卫星 WMTS 和 `mapservice/swdx` 三维高程服务；浏览器端 Key 会出现在请求中，请在天地图控制台限制授权域名并允许实际页面来源。高程瓦片会在浏览器解压、解码为 Cesium Provider，场景采用 1.2 倍垂直夸张并开启光照。没有天地图 Key 时，可用内网 `terrainUrl` 或 Cesium ion 后备地形；ion 令牌放在 `CESIUM_ION_ACCESS_TOKEN`，仅授权必要资源并限制来源。所有地形源不可用时，地图回退到椭球并提示。签名许可证和模块授权已实现；生产数据、容量、安全控制和目标主机验收完成前，API 会拒绝 `DEPLOYMENT_MODE=production`，因此本安装包运行于演示/Mock 模式。

## 升级与回滚

1. 校验安装包哈希和目标架构；保留上一版安装目录与镜像标签。
2. 使用 `scripts/backup.sh /absolute/path/pre-upgrade` 创建完整备份。
3. 加载新镜像并停止应用，然后从安装包根目录执行 `scripts/apply-migrations.sh`。脚本按文件名顺序执行迁移，完成后应用保持停止。
4. 使用新 Compose 文件和 `--no-build --pull never` 启动，再检查 `/health`、`/api/health`、登录、地图和一条示例数据查询。
5. 回滚时停止服务，使用 `CONFIRM_RESTORE=yes scripts/restore.sh ...` 恢复升级前备份，再启动保留的旧镜像版本。数据库降级脚本不用于回滚；回滚方式是恢复完整备份。

升级或回滚时都不要删除 PostgreSQL 数据卷。现场验收前，应在与目标环境操作系统、Docker 版本、架构、挂载权限和本地数据集一致的隔离测试主机上，完整测试安装包、Compose 配置、数据库迁移、备份和恢复。


## 租户许可证与扩展模板

当前使用`DEPLOYMENT_MODE=demo`并设置`LICENSE_REQUIRED=true`、`DEMO_ENABLED=false`验收真实账号的授权，不打开尚未完成的production模式。配置`PLATFORM_ADMIN_IDS`为维护账号ID，账号本身须为启用的admin；仅平台管理员能导入/吊销租户许可证。

签发在仓库外保存私钥的维护机完成。仅将发行公钥JSON复制为`deploy/licensing/trust-roots.json`，不要复制私钥。无许可证时管理员仍可登录授权修复页；在“系统管理 → 租户产品授权”导入证书后按套餐访问业务。API与Worker须挂载相同公钥、配置相同LICENSE_REQUIRED与DEMO_ENABLED。已有服务器先成套备份并执行007迁移；许可证复用该配置表，不新增迁移。公钥和扩展服务配置变更需重启相应服务。

离线包包含`extensions/backend-template`的独立Node/Docker模板、`sdk/packages`的SDK/契约/插件示例源码、`sdk/scripts/license-tool.ts`和无签名载荷示例。前端插件构建及签发工具需要维护机已准备的本项目Node依赖/离线缓存；这些源码不是另一个可直接npm启动的完整主工程。独立后端模板自身没有npm运行依赖。现场接入仍需编写客户适配逻辑并完成真实接口验收。

打包仅复制公钥和示例源码，不复制现场扩展映射中的令牌、真实账号、实际天擎连接配置或签发私钥。服务器扩展映射可放`deploy/licensing/extension-services.json`，其中只有tokenEnv名字，实际令牌需显式注入core-api容器环境；模板服务仅加入内部网络。

## 租户场景配置导出（文件模式）

离线安装包默认不携带某租户已发布的运行时场景包。若只需迁移菜单/图层/主题等声明式配置，可在源机构建机从文件仓库导出：

```bash
npm run export:tenant-delivery -- --tenant customer-a --out /absolute/path/customer-a-delivery
```

若 API 已使用 PostgreSQL，可改用数据库连接导出同结构产物：

```bash
DATABASE_URL="postgres://..." npm run export:tenant-delivery -- --tenant customer-a --out /absolute/path/customer-a-delivery
```

产物包含 `scenario-packs/<sceneId>.json` 与 `DELIVERY_MANIFEST.json`。目标机完成离线安装并登录平台管理员后，在「系统管理 → 场景包」导入 JSON、校验并发布。站点、漫游、模型、视频、PDF 与入库观测不包含在场景 JSON 中。整机恢复可使用 `scripts/backup.sh` / `scripts/restore.sh` 成套恢复数据库与 `platform-files` 卷，目标环境原数据将被覆盖。

导出默认选择已发布配置，通过与管理页相同的场景包契约校验后写出可直接导入的 JSON。清单使用相对路径，复制目录后仍可使用。未发布场景会跳过并记录原因，需要迁移未发布草稿时显式添加 `--draft`。输出目录必须为空，每次交付请使用新目录，防止混入其他客户的旧文件。该命令依赖构建机已安装项目 Node 开发依赖。

场景配置包不包含站点与附件。整库恢复会覆盖目标数据库和文件卷，仅适用于完整环境恢复。向已有多租户环境追加客户，需等待独立的单租户业务迁移功能。

## 单租户业务迁移（PostgreSQL）

迁移包包含指定租户的场景配置、业务 JSON（站点、类型、批次报告、路线、书签、模型引用）和服务器附件。账号、许可证及入库观测不包含在包内。源端先创建一个新的空目录并导出：

```bash
npm run tenant:migrate -- export --tenant source-a --database-url "$DATABASE_URL" --files /srv/dtv/platform-files --out /srv/transfer/source-a
```

将目录安全传到目标主机后，先用目标数据库和文件卷检查冲突及 SHA-256：

```bash
npm run tenant:migrate -- inspect --tenant target-a --database-url "$DATABASE_URL" --files /srv/dtv/platform-files --in /srv/transfer/source-a
```

预检显示 `canImport: true` 后执行导入。已有地区业务、同名场景配置或附件目录会拒绝覆盖。目标租户应先由管理员完成账号、许可证和场景授权配置。迁移前须对目标数据库与文件卷成套备份。
