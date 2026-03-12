#!/usr/bin/env node

import { Command } from "commander";
import { S3Client, PutObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import dotenv from "dotenv";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { createHash } from "crypto";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

// 加载配置文件
let config;
try {
  const configPath = path.join(__dirname, "config.json");
  const configData = await fs.readFile(configPath, "utf8");
  config = JSON.parse(configData);
} catch (error) {
  console.error("❌ 错误: 无法加载配置文件 config.json:", error.message);
  process.exit(1);
}

// 读取 .env
const {
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET_NAME,
  R2_ENDPOINT,
} = process.env;

if (!R2_ENDPOINT) {
  console.error("❌ 错误: 请在 .env 文件中设置 R2_ENDPOINT");
  console.log("示例: R2_ENDPOINT=https://your-account-id.r2.cloudflarestorage.com");
  process.exit(1);
}

console.log(`🔗 使用端点: ${R2_ENDPOINT}`);

// 从 endpoint URL 中提取 account ID（格式：https://<account-id>.r2.cloudflarestorage.com）
const accountIdMatch = R2_ENDPOINT.match(/https:\/\/([^.]+)\.r2\.cloudflarestorage\.com/);
const CLOUDFLARE_ACCOUNT_ID = accountIdMatch ? accountIdMatch[1] : null;

if (!CLOUDFLARE_ACCOUNT_ID) {
  console.warn("⚠️  警告: 无法从 R2_ENDPOINT 中提取 Account ID，公开 URL 可能无法正确生成");
}

const r2Client = new S3Client({
  region: "auto",
  endpoint: R2_ENDPOINT,
  credentials: {
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
  },
});

const imageExtensions = new Set(
  Object.entries(config.mimeTypes)
    .filter(([, mime]) => mime.startsWith("image/"))
    .map(([ext]) => ext.toLowerCase())
);

function parseSkipDirs(value) {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeSkipDirs(list) {
  const normalized = list.map((item) => {
    const trimmed = item.replace(/[/\\]+$/, ""); // 去除末尾分隔符
    return path.normalize(trimmed || item);
  });
  return Array.from(new Set(normalized));
}

function getBucketName(override) {
  const bucket = override || R2_BUCKET_NAME || config.defaultBucketName;
  if (!bucket) {
    console.error("❌ 错误: 请通过 --bucket、R2_BUCKET_NAME 或 config.defaultBucketName 提供桶名");
    process.exit(1);
  }
  return bucket;
}

function buildPublicUrl(bucketName, remoteKey) {
  return CLOUDFLARE_ACCOUNT_ID
    ? `https://pub-${CLOUDFLARE_ACCOUNT_ID}.r2.dev/${remoteKey}`
    : `https://${bucketName}.r2.dev/${remoteKey}`;
}

/**
 * 检查文件是否在 R2 中存在
 */
async function checkFileExists(bucketName, key) {
  try {
    const cmd = new HeadObjectCommand({
      Bucket: bucketName,
      Key: key,
    });
    await r2Client.send(cmd);
    return true;
  } catch (error) {
    if (error.name === "NotFound") {
      return false;
    }
    throw error;
  }
}

/**
 * 计算文件的 MD5 哈希
 */
async function calculateMD5(filePath) {
  const fileBuffer = await fs.readFile(filePath);
  return createHash("md5").update(fileBuffer).digest("hex");
}

/**
 * 获取文件的 MIME 类型
 */
function getMimeType(ext) {
  ext = ext.toLowerCase();
  return config.mimeTypes[ext] || "application/octet-stream";
}

/**
 * 上传单个文件到 R2
 */
async function uploadFileToR2(bucketName, localPath, remoteKey, contentType) {
  const fileStream = await fs.readFile(localPath);

  const cmd = new PutObjectCommand({
    Bucket: bucketName,
    Key: remoteKey,
    Body: fileStream,
    ContentType: contentType,
  });

  await r2Client.send(cmd);
  console.log(`✅ 上传成功: ${remoteKey}`);
  return buildPublicUrl(bucketName, remoteKey);
}

/**
 * 上传地图资源（通用函数）
 * @param {string} mapsDir - 地图图片目录
 * @param {string} mapsJsonPath - maps.json 文件路径
 * @param {string} r2Prefix - R2 存储前缀，默认使用配置文件中的值
 * @param {string} bucketName - 目标桶名称
 */
async function uploadMaps(mapsDir, mapsJsonPath, r2Prefix = config.defaultR2Prefix, bucketName, force = false) {
  console.log(`🚀 开始上传地图资源到 R2 (${path.basename(mapsJsonPath)})...\n`);

  const mapsData = JSON.parse(await fs.readFile(mapsJsonPath, "utf8"));

  // 创建映射表
  const nameToMap = new Map();
  mapsData.maps.forEach((map) => {
    nameToMap.set(map.name, map);
  });

  const files = await fs.readdir(mapsDir);
  const pngFiles = files.filter((file) => file.endsWith(".png"));

  console.log(`📁 找到 ${pngFiles.length} 个 PNG 文件\n`);

  let uploadedCount = 0;
  let skippedCount = 0;
  let duplicateCount = 0;

  const md5Usage = new Map(); // MD5 -> {count, files: [文件名列表]}

  for (const file of pngFiles) {
    try {
      const filePath = path.join(mapsDir, file);
      const fileName = path.basename(file, ".png");

      const md5Hash = await calculateMD5(filePath);
      const remoteKey = `${r2Prefix}${md5Hash}.png`;

      if (!md5Usage.has(md5Hash)) {
        md5Usage.set(md5Hash, { count: 0, files: [] });
      }
      md5Usage.get(md5Hash).files.push(fileName);

      const exists = await checkFileExists(bucketName, remoteKey);

      if (exists && !force) {
        md5Usage.get(md5Hash).count++;

        if (md5Usage.get(md5Hash).count > 1) {
          console.log(`📝 重复内容: ${fileName} 与 ${md5Usage.get(md5Hash).files[0]} MD5 相同`);
          duplicateCount++;
        }

        console.log(`⏭️  跳过已存在: ${file} -> ${remoteKey}`);
        skippedCount++;
      } else {
        if (exists) {
          console.log(`🔄 覆盖已存在: ${file} -> ${remoteKey}`);
        }
        await uploadFileToR2(bucketName, filePath, remoteKey, getMimeType(".png"));
        uploadedCount++;
        md5Usage.get(md5Hash).count = 1;
      }

      const newUrl = buildPublicUrl(bucketName, remoteKey);

      md5Usage.get(md5Hash).files.forEach((name) => {
        if (nameToMap.has(name)) {
          nameToMap.get(name).image = newUrl;
        }
      });
    } catch (error) {
      console.error(`❌ 处理文件失败 ${file}:`, error.message);
    }
  }

  await fs.writeFile(mapsJsonPath, JSON.stringify(mapsData, null, 2), "utf8");

  console.log("\n✅ 处理完成！");
  console.log(`📊 上传成功: ${uploadedCount} 个文件`);
  console.log(`⏭️  跳过已存在: ${skippedCount} 个文件`);
  if (duplicateCount > 0) {
    console.log(`🔀 发现重复内容: ${duplicateCount} 个文件`);
  }
  console.log(`\n📄 ${path.basename(mapsJsonPath)} 已更新`);

  const duplicates = Array.from(md5Usage.entries()).filter(([, info]) => info.files.length > 1);
  if (duplicates.length > 0) {
    console.log("\n📋 重复文件统计:");
    duplicates.forEach(([md5, info]) => {
      console.log(`  - MD5: ${md5.substring(0, 8)}... (${info.files.length} 个文件)`);
      console.log(`    ${info.files.join(", ")}`);
    });
  }
}

/**
 * 上传指定目录的文件
 */
async function uploadDirectory(
  directory,
  { prefix = "", bucketName, skipDirs = [], onlyImages = false, hashNames = false, force = false } = {}
) {
  console.log(`🚀 开始上传目录: ${directory}`);
  if (prefix) {
    console.log(`📂 前缀: ${prefix}`);
  }

  const dirPath = path.resolve(directory);

  try {
    await fs.access(dirPath);
  } catch {
    console.error(`❌ 目录不存在: ${dirPath}`);
    process.exit(1);
  }

  const normalizedSkips = normalizeSkipDirs([...skipDirs, "node_modules"]);

  const shouldSkip = (relativePath) =>
    normalizedSkips.some(
      (skip) => skip && (relativePath === skip || relativePath.startsWith(`${skip}${path.sep}`))
    );

  async function getAllFiles(dir, baseDir = dir) {
    const files = [];
    const entries = await fs.readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relativePath = path.relative(baseDir, fullPath);

      if (entry.name.startsWith(".")) {
        continue; // 跳过隐藏文件/目录
      }

      if (entry.isDirectory()) {
        if (shouldSkip(relativePath)) continue;
        files.push(...(await getAllFiles(fullPath, baseDir)));
      } else {
        if (shouldSkip(path.dirname(relativePath))) continue;
        files.push({ path: fullPath, relativePath });
      }
    }

    return files;
  }

  const allFiles = await getAllFiles(dirPath);
  const files = allFiles.filter((file) => {
    const ext = path.extname(file.path).toLowerCase();
    return onlyImages ? imageExtensions.has(ext) : true;
  });

  console.log(`📄 找到 ${files.length} 个文件\n`);

  let successCount = 0;
  let errorCount = 0;

  for (const file of files) {
    try {
      const fileBuffer = await fs.readFile(file.path);
      const extension = path.extname(file.path);

      let remoteKey;
      if (hashNames) {
        const md5Hash = createHash("md5").update(fileBuffer).digest("hex");
        const fileName = `${md5Hash}${extension}`;
        remoteKey = prefix ? `${prefix}${fileName}` : fileName;
      } else {
        const posixRelativePath = file.relativePath.split(path.sep).join("/");
        remoteKey = prefix ? `${prefix}${posixRelativePath}` : posixRelativePath;
      }

      if (await checkFileExists(bucketName, remoteKey)) {
        if (!force) {
          console.log(`⏭️  跳过已存在: ${file.relativePath} -> ${remoteKey}`);
          continue;
        }
        console.log(`🔄 覆盖已存在: ${file.relativePath} -> ${remoteKey}`);
      }

      const contentType = getMimeType(extension);
      await uploadFileToR2(bucketName, file.path, remoteKey, contentType);
      console.log(`✅ 上传成功: ${file.relativePath} -> ${remoteKey}`);
      successCount++;
    } catch (error) {
      console.error(`❌ 上传失败 ${file.relativePath}:`, error.message);
      errorCount++;
    }
  }

  console.log("\n✅ 上传完成！");
  console.log(`📊 成功: ${successCount} 个文件`);
  console.log(`❌ 失败: ${errorCount} 个文件`);
}

// CLI
const program = new Command();

program
  .name("cf-r2-oss")
  .description("将目录文件重命名为 MD5 并上传至 Cloudflare R2")
  .version("1.0.0");

// 地图上传命令（来自 config）
Object.entries(config.commands).forEach(([cmd, info]) => {
  program
    .command(cmd)
    .description(info.description || "上传地图资源")
    .option("-p, --prefix <prefix>", "远端前缀", config.defaultR2Prefix || "")
    .option("-b, --bucket <name>", "指定 R2 Bucket 名称")
    .option("-f, --force", "覆盖已存在的文件")
    .action(async (options) => {
      const bucketName = getBucketName(options.bucket);
      try {
        await uploadMaps(
          path.join(__dirname, info.directory),
          path.join(__dirname, info.jsonFile),
          options.prefix ?? config.defaultR2Prefix,
          bucketName,
          options.force
        );
      } catch (error) {
        console.error("❌ 执行失败:", error.message);
        process.exit(1);
      }
    });
});

program
  .command("upload")
  .argument("<directory>", "要上传的目录")
  .option("-p, --prefix <prefix>", "远端前缀", "")
  .option("-b, --bucket <name>", "指定 R2 Bucket 名称")
  .option("--skip-dirs <list>", "以逗号分隔的相对目录前缀（例：build,dist）", parseSkipDirs, [])
  .option("-f, --force", "覆盖已存在的文件")
  .description("上传任意目录")
  .action(async (directory, options) => {
    const bucketName = getBucketName(options.bucket);
    const skipDirs = normalizeSkipDirs(options.skipDirs);
    try {
      await uploadDirectory(directory, {
        prefix: options.prefix || "",
        bucketName,
        skipDirs,
        hashNames: false,
        force: options.force,
      });
    } catch (error) {
      console.error("❌ 执行失败:", error.message);
      process.exit(1);
    }
  });

program
  .command("upload-images")
  .argument("<directory>", "只上传图片的目录")
  .option("-p, --prefix <prefix>", "远端前缀", "")
  .option("-b, --bucket <name>", "指定 R2 Bucket 名称")
  .option("--skip-dirs <list>", "以逗号分隔的相对目录前缀（例：build,dist）", parseSkipDirs, [])
  .option("-f, --force", "覆盖已存在的文件")
  .description("仅上传图片文件")
  .action(async (directory, options) => {
    const bucketName = getBucketName(options.bucket);
    const skipDirs = normalizeSkipDirs(options.skipDirs);
    try {
      await uploadDirectory(directory, {
        prefix: options.prefix || "",
        bucketName,
        skipDirs,
        onlyImages: true,
        hashNames: true,
        force: options.force,
      });
    } catch (error) {
      console.error("❌ 执行失败:", error.message);
      process.exit(1);
    }
  });

program.parseAsync().catch((error) => {
  console.error("❌ 执行失败:", error.message);
  process.exit(1);
});