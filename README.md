# 照片变清晰

离线照片超分辨率网页 app（PWA）。照片只在本机处理。

- 部署：把整个文件夹放到任意 HTTPS 静态托管（如 GitHub Pages）。iPhone 上不能直接双击 index.html 使用。
- 安装：用 Safari 打开网址 → 分享 → 添加到主屏幕 → 联网从主屏幕打开一次，看到“可以断网使用”后即可断网。
- 更新文件后，把 `sw.js` 里的 `qingxi-v5` 改成新版本号，手机才会取新文件。
- 计算方式：WebGPU → WebGL → WASM 依次尝试，启动时自检。用 `?engine=webgl` 可强制指定。

模型：标准 Real-ESRGAN general-x4v3，高画质 RealESRGAN_x4plus（均为 BSD-3-Clause），权重转为 fp16。推理库：TensorFlow.js（Apache-2.0）。示例照片：Chelsea（CC0）。

## 隐私限制

页面、计算线程和离线缓存三处都只允许从本站下载（GET），发往其他网站的请求和一切上传请求会被拦截。修改代码时请保留 `index.html` 和 `sw.js` 里的 Content-Security-Policy，以及 `worker.js` 开头的限制。
