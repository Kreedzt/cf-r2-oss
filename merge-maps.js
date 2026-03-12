#!/usr/bin/env node

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 合并多个地图 JSON 文件
 */
async function mergeMaps() {
  console.log('🔄 开始合并地图 JSON 文件...\n');

  // 定义要合并的文件
  const mapFiles = [
    { name: 'Hell Diver', file: 'maps.json' },
    { name: 'Pacific & Edelweiss', file: 'maps2.json' },
    { name: 'GFL Castling', file: 'map_castling.json' }
  ];

  // 创建最终合并的地图数组
  const mergedMaps = {
    maps: []
  };

  // 读取并合并所有地图文件
  for (const source of mapFiles) {
    const filePath = path.join(__dirname, source.file);

    try {
      const content = await fs.readFile(filePath, 'utf8');
      const data = JSON.parse(content);

      console.log(`📄 读取 ${source.name} (${source.file})`);
      console.log(`  - 找到 ${data.maps.length} 个地图\n`);

      // 直接添加地图，不包含 source 信息
      mergedMaps.maps.push(...data.maps);

    } catch (error) {
      console.error(`❌ 读取文件失败 ${source.file}:`, error.message);
    }
  }

  // 按名称排序
  mergedMaps.maps.sort((a, b) => a.name.localeCompare(b.name));

  // 保存合并后的文件
  const outputPath = path.join(__dirname, 'maps_result.json');
  await fs.writeFile(
    outputPath,
    JSON.stringify(mergedMaps, null, 2),
    'utf8'
  );

  console.log('\n✅ 合并完成！');
  console.log(`📊 总计: ${mergedMaps.maps.length} 个地图`);
  console.log(`📁 输出文件: maps_result.json\n`);

  // 找出重复的地图名称
  const nameDuplicates = {};
  mergedMaps.maps.forEach(map => {
    if (!nameDuplicates[map.name]) {
      nameDuplicates[map.name] = [];
    }
    nameDuplicates[map.name].push(map);
  });

  const duplicates = Object.entries(nameDuplicates).filter(([name, maps]) => maps.length > 1);
  if (duplicates.length > 0) {
    console.log('\n⚠️  发现重复的地图名称:');
    duplicates.forEach(([name, maps]) => {
      console.log(`  - ${name} (重复 ${maps.length} 次)`);
    });
  }

  // 找出重复的 URL（相同内容的地图）
  const urlDuplicates = {};
  mergedMaps.maps.forEach(map => {
    if (!urlDuplicates[map.image]) {
      urlDuplicates[map.image] = [];
    }
    urlDuplicates[map.image].push(map);
  });

  const contentDuplicates = Object.entries(urlDuplicates).filter(([url, maps]) => maps.length > 1);
  if (contentDuplicates.length > 0) {
    console.log('\n🔀 发现内容相同的地图:');
    contentDuplicates.forEach(([url, maps]) => {
      console.log(`  - ${url} (${maps.length} 个地图共享)`);
    });
  }

  return outputPath;
}

// 运行合并
if (import.meta.url === `file://${process.argv[1]}`) {
  mergeMaps().catch(console.error);
}

export { mergeMaps };