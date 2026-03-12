# CF R2 OSS

将目录中的文件重命名为 MD5 并上传至 Cloudflare R2，支持通用上传、仅图片上传，以及预设的地图资源上传命令。

## 安装

```bash
pnpm install
# 或
npm install
```

## 配置

- `.env`（至少需要）：
  - `R2_ENDPOINT`（示例：`https://<account-id>.r2.cloudflarestorage.com`）
  - `R2_ACCESS_KEY_ID`
  - `R2_SECRET_ACCESS_KEY`
  - `R2_BUCKET_NAME`（可被 CLI 覆盖或由 config 默认兜底）
- `config.json`
  - `commands`：预设地图命令（目录 + 对应 json）
  - `mimeTypes`：MIME 映射
  - `defaultBucketName`：未传参且无环境变量时的桶名兜底
  - `defaultR2Prefix`：默认远端前缀

桶名优先级：`--bucket` > `R2_BUCKET_NAME` > `config.defaultBucketName`。

## CLI 用法

所有命令均通过 `cf-r2-oss`（或 `node index.js`）调用。

### 1) 通用上传

```bash
cf-r2-oss upload <directory> [options]
```

- `-p, --prefix <prefix>` 远端前缀
- `-b, --bucket <name>` 指定桶名
- `--skip-dirs <list>` 以逗号分隔的相对目录前缀，例：`build,dist`

### 2) 仅上传图片

```bash
cf-r2-oss upload-images <directory> [options]
```

- 选项同 `upload`，但仅处理图片扩展名（由 `mimeTypes` 中的 `image/*` 判断）。

### 3) 预设地图命令

`config.commands` 中的条目会自动生成同名子命令，例如：

```bash
cf-r2-oss maps
cf-r2-oss maps2
cf-r2-oss castling
```

- 可选：`-p, --prefix <prefix>` 指定远端前缀（默认 `defaultR2Prefix`）
- 可选：`-b, --bucket <name>` 指定桶名

## 示例

- 上传目录并指定桶、前缀：

```bash
cf-r2-oss upload ./assets --bucket my-bucket --prefix images/
```

- 上传图片并跳过目录：

```bash
cf-r2-oss upload-images ./photos --skip-dirs build,dist,temp
```

- 上传地图资源：

```bash
cf-r2-oss maps --bucket game-bucket --prefix rwr-maps/
```

## 目录跳过规则

- `--skip-dirs` 按相对路径前缀匹配（含子目录），默认也会跳过 `node_modules` 和所有隐藏文件/目录。

## 公开访问提示

- 若 `R2_ENDPOINT` 形如 `https://<account-id>.r2.cloudflarestorage.com`，则生成的公网地址为 `https://pub-<account-id>.r2.dev/<key>`；否则回退到 `https://<bucket>.r2.dev/<key>`。