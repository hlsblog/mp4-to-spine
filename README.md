# MP4 转帧动画处理程序

将 MP4 视频转换为透明背景的帧动画序列图，并去除左上角和右下角的水印。

## 功能特点

- 🎬 从 MP4 视频中提取帧序列
- 🖼️ 自动背景透明化处理
- 💧 去除左上角和右下角水印
- ⚡ 高性能图片处理（基于 sharp）

## 安装依赖

```bash
npm install
```

## 使用方法

### 基本用法

```bash
npm start
```

默认配置：
- 输入视频：`./input/video.mp4`
- 输出目录：`./output/frames`
- 帧率：10 fps

### 自定义输入和输出

```bash
node index.js <输入视频路径> <输出目录>
```

示例：
```bash
node index.js ./my-video.mp4 ./my-frames
```

## 配置说明

在 [`index.js`](index.js) 文件中可以修改以下配置：

```javascript
const config = {
  // 输入视频路径
  inputVideo: './input/video.mp4',
  // 输出帧目录
  outputDir: './output/frames',
  // 帧率（每秒提取多少帧）
  fps: 10,
  // 输出图片格式
  format: 'png',
  // 水印配置（百分比）
  watermark: {
    // 左上角水印区域
    topLeft: { x: 0, y: 0, width: 10, height: 5 },
    // 右下角水印区域
    bottomRight: { x: 0, y: 0, width: 10, height: 5 }
  },
  // 背景透明化配置
  transparency: {
    enabled: true,
    threshold: 240,  // 背景颜色阈值（0-255）
    tolerance: 30    // 容差值
  }
};
```

## 目录结构

```
mp4-to-frame/
├── index.js          # 主程序
├── package.json      # 项目配置
├── README.md         # 说明文档
├── input/            # 输入视频目录
│   └── video.mp4
└── output/           # 输出帧目录
    └── frames/
        ├── frame-0001.png
        ├── frame-0002.png
        └── ...
```

## 系统要求

- Node.js >= 18.x（推荐）
- FFmpeg（用于视频处理）

### 安装 FFmpeg

**macOS:**
```bash
brew install ffmpeg
```

**Linux:**
```bash
sudo apt-get install ffmpeg
```

**Windows:**
从 https://ffmpeg.org/download.html 下载并安装

## 注意事项

1. 水印去除效果取决于水印的复杂程度，简单的水印效果更好
2. 背景透明化主要针对白色/浅色背景
3. 处理大量帧时可能需要较长时间

## 许可证

MIT
