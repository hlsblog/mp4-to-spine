import ffmpeg from 'fluent-ffmpeg';
import sharp from 'sharp';
import { mkdir, readdir, writeFile } from 'fs/promises';
import { join, dirname, basename } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

// 获取当前文件目录
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 配置选项
const config = {
  // 输入视频路径
  inputVideo: process.argv[2] || './input/video.mp4',
  // 输出帧目录
  outputDir: process.argv[3] || './output/frames',
  // 帧数量（总共提取多少帧）
  frameCount: 25,
  // 是否从视频中间截取（如果为 true，则提取视频中间部分的帧）
  cropFromMiddle: true,
  // 输出图片格式
  format: 'png',
  // 水印配置（像素值）- 针对 720x1280 视频
  watermark: {
    // 左上角水印区域 (x, y, width, height) - 像素值
    topLeft: { x: 0, y: 0, width: 150, height: 80 },
    // 右下角水印区域 (x, y, width, height) - 像素值，0 表示不处理
    bottomRight: { x: 0, y: 0, width: 0, height: 0 }
  },
  // 背景透明化配置
  transparency: {
    // 是否启用背景透明化
    enabled: true,
    // 背景颜色阈值（0-255），用于识别背景色
    threshold: 200,
    // 容差值，用于颜色匹配
    tolerance: 55
  },
  // 图片压缩配置
  compression: {
    // 是否启用压缩
    enabled: true,
    // PNG 压缩级别 (0-9)，9 为最高压缩
    pngLevel: 9,
    // JPEG 质量 (0-100)
    jpegQuality: 80
  },
  // 纹理图集配置（合并到单张图片）
  atlas: {
    // 是否生成纹理图集
    enabled: true,
    // 图集名称
    name: 'character_atlas',
    // 每行帧数（自动计算如果设为 0）
    columns: 5,
    // 帧之间的间距（像素）
    padding: 2
  },
  // Spine 动画配置
  spine: {
    // 是否生成 Spine 动画
    enabled: true,
    // 输出目录
    outputDir: './output/spine',
    // 动画名称
    name: 'character',
    // 帧率
    frameRate: 30
  }
};

/**
 * 确保目录存在
 */
async function ensureDir(dir) {
  try {
    await mkdir(dir, { recursive: true });
  } catch (err) {
    // 目录已存在
  }
}

/**
 * 从视频中提取帧（截取中间部分）
 */
async function extractFrames(videoPath, outputDir, frameCount, cropFromMiddle = true) {
  console.log(`开始从视频提取帧：${videoPath}，目标帧数：${frameCount}`);
  
  await ensureDir(outputDir);
  
  // 先获取视频时长和帧率
  const getVideoInfo = () => {
    return new Promise((resolve, reject) => {
      ffmpeg(videoPath).ffprobe((err, data) => {
        if (err) reject(err);
        else resolve({
          duration: data.format.duration,
          fps: data.video_streams?.[0]?.r_frame_rate 
            ? parseFloat(data.video_streams[0].r_frame_rate.split('/').reduce((a, b) => a / b))
            : 30
        });
      });
    });
  };
  
  try {
    const { duration, fps: videoFps } = await getVideoInfo();
    console.log(`视频时长：${duration.toFixed(2)}秒，原始帧率：${videoFps} fps`);
    
    // 计算视频总帧数
    const totalFrames = Math.floor(duration * videoFps);
    console.log(`视频总帧数：${totalFrames}`);
    
    // 计算中间 20 帧的起始和结束位置
    const startFrame = Math.floor((totalFrames - frameCount) / 2);
    const endFrame = startFrame + frameCount - 1; // 包含结束帧
    
    // 计算起始时间和持续时间（秒）- 多提取一帧确保得到 frameCount 帧
    const startTime = startFrame / videoFps;
    const clipDuration = (frameCount + 1) / videoFps;
    
    console.log(`截取中间 ${frameCount} 帧：第 ${startFrame} 帧 到 第 ${endFrame} 帧`);
    console.log(`起始时间：${startTime.toFixed(2)}秒，持续时间：${clipDuration.toFixed(2)}秒`);
    
    return new Promise((resolve, reject) => {
      ffmpeg(videoPath)
        .setStartTime(startTime)
        .setDuration(clipDuration)
        .fps(videoFps)
        .frames(frameCount)
        .on('start', (commandLine) => {
          console.log(`FFmpeg 命令：${commandLine}`);
        })
        .on('progress', (progress) => {
          console.log(`处理进度：${Math.round(progress.percent || 0)}%`);
        })
        .on('end', () => {
          console.log('帧提取完成');
          resolve();
        })
        .on('error', (err) => {
          console.error('帧提取错误:', err);
          reject(err);
        })
        .save(`${outputDir}/frame-%04d.${config.format}`);
    });
  } catch (err) {
    console.error('获取视频信息失败:', err);
    throw err;
  }
}

/**
 * 去除水印区域
 * 使用背景色（白色）填充水印区域
 */
async function removeWatermark(imageBuffer, watermarkConfig, width, height) {
  const { topLeft, bottomRight } = watermarkConfig;
  
  // 加载图片
  let image = sharp(imageBuffer);
  const metadata = await image.metadata();
  const imgWidth = metadata.width || width;
  const imgHeight = metadata.height || height;
  
  // 获取原始像素数据
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  const pixels = new Uint8Array(data);
  
  // 处理左上角水印 - 用白色填充
  if (topLeft.width > 0 && topLeft.height > 0) {
    const startX = topLeft.x;
    const startY = topLeft.y;
    const watermarkWidth = Math.min(topLeft.width, imgWidth - startX);
    const watermarkHeight = Math.min(topLeft.height, imgHeight - startY);
    
    for (let y = startY; y < startY + watermarkHeight; y++) {
      for (let x = startX; x < startX + watermarkWidth; x++) {
        const idx = (y * imgWidth + x) * 4;
        pixels[idx] = 255;     // R
        pixels[idx + 1] = 255; // G
        pixels[idx + 2] = 255; // B
        pixels[idx + 3] = 255; // A
      }
    }
  }
  
  // 处理右下角水印 - 用白色填充
  if (bottomRight.width > 0 && bottomRight.height > 0) {
    const startX = imgWidth - bottomRight.x - bottomRight.width;
    const startY = imgHeight - bottomRight.y - bottomRight.height;
    const watermarkWidth = Math.min(bottomRight.width, startX);
    const watermarkHeight = Math.min(bottomRight.height, startY);
    
    for (let y = startY; y < startY + watermarkHeight; y++) {
      for (let x = startX; x < startX + watermarkWidth; x++) {
        const idx = (y * imgWidth + x) * 4;
        pixels[idx] = 255;     // R
        pixels[idx + 1] = 255; // G
        pixels[idx + 2] = 255; // B
        pixels[idx + 3] = 255; // A
      }
    }
  }
  
  // 返回处理后的图片 buffer（PNG 格式）
  return await sharp(pixels, {
    raw: {
      width: imgWidth,
      height: imgHeight,
      channels: 4
    }
  }).png().toBuffer();
}

/**
 * 背景透明化处理
 * 将所有背景色区域透明化，并添加边缘平滑（抗锯齿）处理
 */
async function makeBackgroundTransparent(imageBuffer, transparencyConfig) {
  if (!transparencyConfig.enabled) {
    return sharp(imageBuffer);
  }
  
  const { threshold, tolerance } = transparencyConfig;
  
  // 加载图片并确保有 alpha 通道
  let image = sharp(imageBuffer);
  const metadata = await image.metadata();
  const imgWidth = metadata.width;
  const imgHeight = metadata.height;
  
  // 获取原始像素数据
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels = new Uint8Array(data);
  const result = new Uint8Array(data.length);
  
  const minThreshold = Math.max(0, threshold - tolerance);
  
  // 检查像素是否为背景色
  const isBackground = (r, g, b) => {
    if (r >= minThreshold && g >= minThreshold && b >= minThreshold) {
      const distance = Math.sqrt(
        Math.pow(255 - r, 2) +
        Math.pow(255 - g, 2) +
        Math.pow(255 - b, 2)
      );
      return distance < tolerance * 1.732;
    }
    return false;
  };
  
  // 获取像素索引
  const getIdx = (x, y) => (y * imgWidth + x) * 4;
  
  // 检查坐标是否在图像内
  const isInBounds = (x, y) => x >= 0 && x < imgWidth && y >= 0 && y < imgHeight;
  
  // 第一步：标记所有背景区域
  const isBackgroundMap = new Uint8Array(imgWidth * imgHeight);
  for (let y = 0; y < imgHeight; y++) {
    for (let x = 0; x < imgWidth; x++) {
      const idx = getIdx(x, y);
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      if (isBackground(r, g, b)) {
        isBackgroundMap[y * imgWidth + x] = 1;
      }
    }
  }
  
  // 第二步：使用洪水填充从边缘开始标记外部背景
  const isExternalBackground = new Uint8Array(imgWidth * imgHeight);
  const queue = [];
  const directions = [
    { dx: 0, dy: -1 }, { dx: 0, dy: 1 },
    { dx: -1, dy: 0 }, { dx: 1, dy: 0 }
  ];
  
  // 从四个角开始填充
  const corners = [
    { x: 0, y: 0 },
    { x: imgWidth - 1, y: 0 },
    { x: 0, y: imgHeight - 1 },
    { x: imgWidth - 1, y: imgHeight - 1 }
  ];
  
  for (const { x, y } of corners) {
    if (isBackgroundMap[y * imgWidth + x] === 1 && !isExternalBackground[y * imgWidth + x]) {
      queue.push({ x, y });
      isExternalBackground[y * imgWidth + x] = 1;
    }
  }
  
  // 洪水填充
  while (queue.length > 0) {
    const { x, y } = queue.shift();
    
    for (const { dx, dy } of directions) {
      const nx = x + dx;
      const ny = y + dy;
      
      if (isInBounds(nx, ny) && isBackgroundMap[ny * imgWidth + nx] === 1 && !isExternalBackground[ny * imgWidth + nx]) {
        isExternalBackground[ny * imgWidth + nx] = 1;
        queue.push({ x: nx, y: ny });
      }
    }
  }
  
  // 第三步：创建透明蒙版和边缘平滑
  for (let y = 0; y < imgHeight; y++) {
    for (let x = 0; x < imgWidth; x++) {
      const srcIdx = getIdx(x, y);
      const mapIdx = y * imgWidth + x;
      
      result[srcIdx] = pixels[srcIdx];     // R
      result[srcIdx + 1] = pixels[srcIdx + 1]; // G
      result[srcIdx + 2] = pixels[srcIdx + 2]; // B
      
      if (isExternalBackground[mapIdx] === 1) {
        // 外部背景区域 - 完全透明
        result[srcIdx + 3] = 0;
      } else {
        // 实体区域 - 检查是否为边缘像素，进行抗锯齿处理
        let isEdge = false;
        for (const { dx, dy } of directions) {
          const nx = x + dx;
          const ny = y + dy;
          if (isInBounds(nx, ny) && isExternalBackground[ny * imgWidth + nx] === 1) {
            isEdge = true;
            break;
          }
        }
        
        if (isEdge) {
          // 边缘像素 - 计算与背景的混合度，实现抗锯齿
          let backgroundNeighbors = 0;
          let totalNeighbors = 0;
          
          // 检查 8 邻域
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (isInBounds(nx, ny)) {
                totalNeighbors++;
                if (isExternalBackground[ny * imgWidth + nx] === 1) {
                  backgroundNeighbors++;
                }
              }
            }
          }
          
          // 根据背景邻居比例调整 alpha 值，实现平滑边缘
          const alphaRatio = 1 - (backgroundNeighbors / totalNeighbors);
          result[srcIdx + 3] = Math.floor(255 * alphaRatio);
        } else {
          // 非边缘实体 - 保持不透明
          result[srcIdx + 3] = 255;
        }
      }
    }
  }
  
  return sharp(result, {
    raw: {
      width: imgWidth,
      height: imgHeight,
      channels: 4
    }
  });
}

/**
 * 处理单张图片（去水印 + 透明化 + 压缩）
 */
async function processImage(imagePath, outputPath, watermarkConfig, transparencyConfig, compressionConfig) {
  try {
    // 读取原始图片数据
    const imageBuffer = await sharp(imagePath).ensureAlpha().toBuffer();
    
    // 获取图片尺寸
    const metadata = await sharp(imageBuffer).metadata();
    const width = metadata.width;
    const height = metadata.height;
    
    // 去除水印（返回 PNG buffer）
    const watermarkedBuffer = await removeWatermark(imageBuffer, watermarkConfig, width, height);
    
    // 背景透明化（边缘检测）
    let processedImage = await makeBackgroundTransparent(watermarkedBuffer, transparencyConfig);
    
    // 图片压缩
    if (compressionConfig.enabled) {
      processedImage = processedImage.png({ 
        compressionLevel: compressionConfig.pngLevel,
        adaptiveFiltering: true
      });
    } else {
      processedImage = processedImage.png();
    }
    
    // 保存处理后的图片
    await processedImage.toFile(outputPath);
    
    console.log(`处理完成：${outputPath}`);
  } catch (err) {
    console.error(`处理图片失败 ${imagePath}:`, err);
    throw err;
  }
}

/**
 * 批量处理所有帧图片（去水印 + 透明化 + 压缩）
 */
async function processAllFrames(outputDir, watermarkConfig, transparencyConfig, compressionConfig) {
  console.log('开始处理帧图片...');
  
  const files = await readdir(outputDir);
  const imageFiles = files.filter(f => 
    f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.jpeg')
  ).sort();
  
  console.log(`找到 ${imageFiles.length} 帧图片`);
  
  for (const file of imageFiles) {
    const inputPath = join(outputDir, file);
    const outputPath = inputPath; // 覆盖原文件，或使用不同名称
    
    await processImage(inputPath, outputPath, watermarkConfig, transparencyConfig, compressionConfig);
  }
  
  console.log('所有帧处理完成');
}

/**
 * 计算帧的边界框（非透明像素区域）
 */
async function getFrameBounds(imagePath) {
  const { data, info } = await sharp(imagePath).raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  
  let minX = width, minY = height, maxX = 0, maxY = 0;
  let hasContent = false;
  
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const alpha = data[idx + 3];
      
      if (alpha > 0) {
        hasContent = true;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  
  if (!hasContent) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1
  };
}

/**
 * 生成纹理图集（将多帧合并到单张图片）
 */
async function generateTextureAtlas(frames, outputDir, atlasConfig) {
  console.log('开始生成纹理图集...');
  
  await ensureDir(outputDir);
  
  const atlasName = atlasConfig.name;
  const padding = atlasConfig.padding || 2;
  
  // 获取所有帧的尺寸信息
  const frameData = [];
  let maxWidth = 0;
  let maxHeight = 0;
  let totalWidth = 0;
  let totalHeight = 0;
  
  for (const frame of frames) {
    const metadata = await sharp(frame.imagePath).metadata();
    frameData.push({
      ...frame,
      width: metadata.width,
      height: metadata.height
    });
    maxWidth = Math.max(maxWidth, metadata.width);
    maxHeight = Math.max(maxHeight, metadata.height);
  }
  
  // 计算网格布局
  const frameCount = frameData.length;
  const columns = atlasConfig.columns || Math.ceil(Math.sqrt(frameCount));
  const rows = Math.ceil(frameCount / columns);
  
  // 计算图集尺寸
  const atlasWidth = columns * (maxWidth + padding) - padding;
  const atlasHeight = rows * (maxHeight + padding) - padding;
  
  console.log(`网格布局：${columns}x${rows}，图集尺寸：${atlasWidth}x${atlasHeight}`);
  
  // 创建空白画布（透明背景）
  const atlasCanvas = sharp({
    create: {
      width: atlasWidth,
      height: atlasHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  });
  
  // 准备复合数组
  const composite = [];
  const framePositions = [];
  
  for (let i = 0; i < frameData.length; i++) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = col * (maxWidth + padding);
    const y = row * (maxHeight + padding);
    
    const frame = frameData[i];
    // 居中放置帧
    const offsetX = x + Math.floor((maxWidth - frame.width) / 2);
    const offsetY = y + Math.floor((maxHeight - frame.height) / 2);
    
    composite.push({
      input: frame.imagePath,
      top: offsetY,
      left: offsetX
    });
    
    framePositions.push({
      ...frame,
      x: offsetX,
      y: offsetY,
      gridX: col,
      gridY: row
    });
  }
  
  // 合成图集
  const atlasBuffer = await atlasCanvas
    .composite(composite)
    .png({ compressionLevel: config.compression.pngLevel })
    .toBuffer();
  
  // 保存图集
  const atlasPath = join(outputDir, `${atlasName}.png`);
  await writeFile(atlasPath, atlasBuffer);
  console.log(`已生成纹理图集：${atlasPath}`);
  
  // 生成帧数据 JSON
  const frameDataJson = {
    atlasName,
    atlasSize: { width: atlasWidth, height: atlasHeight },
    frameSize: { width: maxWidth, height: maxHeight },
    grid: { columns, rows },
    padding,
    frames: framePositions.map((f, i) => ({
      index: i,
      name: `${atlasName}_${String(i).padStart(4, '0')}`,
      x: f.x,
      y: f.y,
      width: f.width,
      height: f.height,
      sourceFile: f.file
    }))
  };
  
  const frameDataPath = join(outputDir, `${atlasName}_data.json`);
  await writeFile(frameDataPath, JSON.stringify(frameDataJson, null, 2));
  console.log(`已生成帧数据：${frameDataPath}`);
  
  return { atlasPath, frameData };
}

/**
 * 生成 Spine 纹理图集
 */
async function generateSpineAtlas(frames, outputDir, config) {
  console.log('生成 Spine 纹理图集...');
  
  const atlasName = config.name;
  const framesDir = config.framesDir || './output/frames';
  
  // 复制帧图片到 spine 目录
  const { copyFile } = await import('fs/promises');
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const frameName = `${atlasName}_${String(i).padStart(4, '0')}`;
    const destName = `${frameName}.png`;
    await copyFile(frame.imagePath, join(outputDir, destName));
  }
  
  // 生成 .atlas 文件 - Spine 标准格式
  let atlasContent = '';
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const frameName = `${atlasName}_${String(i).padStart(4, '0')}`;
    
    // 页面信息
    atlasContent += `${frameName}.png\n`;
    atlasContent += `size: ${frame.bounds.width || 1},${frame.bounds.height || 1}\n`;
    atlasContent += `format: RGBA8888\n`;
    atlasContent += `filter: Linear,Linear\n`;
    atlasContent += `repeat: none\n`;
    
    // 区域信息
    atlasContent += `${frameName}\n`;
    atlasContent += `  rotate: false\n`;
    atlasContent += `  xy: 0, 0\n`;
    atlasContent += `  size: ${frame.bounds.width || 1}, ${frame.bounds.height || 1}\n`;
    atlasContent += `  orig: ${frame.bounds.width || 1}, ${frame.bounds.height || 1}\n`;
    atlasContent += `  offset: ${frame.bounds.x}, ${frame.bounds.y}\n`;
    atlasContent += `  index: ${i}\n`;
    atlasContent += `\n`;
  }
  
  await writeFile(join(outputDir, `${atlasName}.atlas`), atlasContent);
  console.log(`已生成：${atlasName}.atlas`);
  console.log(`已复制 ${frames.length} 帧图片到 ${outputDir}`);
}

/**
 * 生成 Spine JSON 动画数据
 */
async function generateSpineJson(frames, outputDir, config) {
  console.log('生成 Spine JSON 动画数据...');
  
  const skeletonName = config.name;
  const frameRate = config.frameRate;
  
  // 构建骨骼和动画数据
  const slots = [];
  const attachments = {};
  const animations = {};
  
  // 创建主插槽
  slots.push({
    name: 'main',
    bone: 'root',
    attachment: 'main'
  });
  
  // 创建附件（每帧一个）
  const frames_data = {};
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const frameName = `${skeletonName}_${String(i).padStart(4, '0')}`;
    frames_data[String(i / frameRate)] = {
      name: frameName
    };
  }
  
  attachments[skeletonName] = {
    main: {
      type: 'region',
      path: skeletonName,
      x: 0,
      y: 0,
      width: frames[0]?.bounds.width || 720,
      height: frames[0]?.bounds.height || 1280
    }
  };
  
  // 创建动画
  animations['animation'] = {
    slots: {
      main: {
        attachment: {
          '0': { name: skeletonName },
          [String((frames.length - 1) / frameRate)]: { name: skeletonName }
        }
      }
    },
    timelines: [{
      type: 'attachment',
      slot: 'main',
      frames: Object.keys(frames_data).map(time => ({
        time: parseFloat(time),
        value: frames_data[time].name
      }))
    }]
  };
  
  // 构建完整的 JSON 结构
  const spineJson = {
    skeleton: {
      hash: Date.now().toString(),
      sp: '4.0',
      skeletonName: skeletonName,
      fps: frameRate,
      images: '../frames/',
      audio: ''
    },
    bones: [{ name: 'root' }],
    slots: slots,
    defaultSkin: {
      [skeletonName]: attachments[skeletonName]
    },
    animations: animations
  };
  
  await writeFile(join(outputDir, `${skeletonName}.json`), JSON.stringify(spineJson, null, 2));
  console.log(`已生成：${skeletonName}.json`);
}

/**
 * 生成 Spine 动画
 */
async function generateSpineAnimation(framesDir, spineConfig, atlasConfig) {
  console.log('开始生成 Spine 动画...');
  
  const outputDir = spineConfig.outputDir;
  await ensureDir(outputDir);
  
  // 获取所有帧
  const files = await readdir(framesDir);
  const imageFiles = files.filter(f =>
    f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.jpeg')
  ).sort();
  
  console.log(`找到 ${imageFiles.length} 帧图片`);
  
  // 获取每帧的边界框
  const frames = [];
  for (const file of imageFiles) {
    const imagePath = join(framesDir, file);
    const bounds = await getFrameBounds(imagePath);
    frames.push({ file, imagePath, bounds });
  }
  
  // 生成纹理图集（合并到单张图片）
  if (atlasConfig && atlasConfig.enabled) {
    await generateTextureAtlas(frames, outputDir, atlasConfig);
  }
  
  // 生成 Spine 标准图集（单帧文件）
  await generateSpineAtlas(frames, outputDir, { ...spineConfig, framesDir });
  
  // 生成 JSON 动画数据
  await generateSpineJson(frames, outputDir, spineConfig);
  
  console.log('Spine 动画生成完成');
}

/**
 * 主函数
 */
async function main() {
  console.log('=== MP4 转帧动画处理程序 ===');
  console.log(`输入视频：${config.inputVideo}`);
  console.log(`输出目录：${config.outputDir}`);
  console.log(`目标帧数：${config.frameCount} 帧`);
  
  try {
    // 1. 提取帧（提取 config.frameCount 帧）
    await extractFrames(config.inputVideo, config.outputDir, config.frameCount);
    
    // 2. 处理所有帧（去水印 + 透明背景 + 压缩）
    await processAllFrames(
      config.outputDir,
      config.watermark,
      config.transparency,
      config.compression
    );
    
    // 3. 生成纹理图集（合并到单张图片）
    if (config.atlas.enabled) {
      console.log('生成纹理图集...');
      const files = await readdir(config.outputDir);
      const imageFiles = files.filter(f =>
        f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.jpeg')
      ).sort();
      
      const frames = [];
      for (const file of imageFiles) {
        const imagePath = join(config.outputDir, file);
        const bounds = await getFrameBounds(imagePath);
        frames.push({ file, imagePath, bounds });
      }
      
      const atlasOutputDir = join(config.outputDir, '../spine');
      await ensureDir(atlasOutputDir);
      await generateTextureAtlas(frames, atlasOutputDir, config.atlas);
    }
    
    // 4. 生成 Spine 动画
    if (config.spine.enabled) {
      await generateSpineAnimation(config.outputDir, config.spine, config.atlas);
    }
    
    console.log('=== 处理完成 ===');
  } catch (err) {
    console.error('处理失败:', err);
    process.exit(1);
  }
}

// 运行主程序
main();
