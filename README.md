# MatrixSpy

<p align="center">
  <img src="extension/resources/Plugin.png" alt="MatrixSpy Logo" width="200"/>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.matrixspy">
    <img src="https://img.shields.io/badge/VS%20Code-Marketplace-blue?logo=visual-studio-code" alt="VS Code Marketplace"/>
  </a>
  <a href="https://open-vsx.org/extension/maiwulanjiangmaiming/matrixspy">
    <img src="https://img.shields.io/open-vsx/v/maiwulanjiangmaiming/matrixspy?label=Open%20VSX&style=flat&color=2C2255" alt="Open VSX Version"/>
  </a>
</p>

<p align="center">
  <a href="extension/README.md">中文文档</a> · <a href="extension/README.en.md">English Docs</a>
</p>

---

一个强大的 VS Code 扩展，用于浏览、可视化和导出 MATLAB `.mat` 文件。

**📖 请阅读 [extension/README.md](extension/README.md)（中文）或 [extension/README.en.md](extension/README.en.md)（English）查看完整文档。**

> 💡 我是个人开发者，纯靠兴趣维护这个项目。如果 MatrixSpy 对你有帮助，希望能动动发财的小手点个 ⭐ Star，谢谢！

---

A powerful VS Code extension for exploring, visualizing, and exporting MATLAB `.mat` files.

**📖 See [extension/README.en.md](extension/README.en.md) for full English documentation.**

> 💡 I'm a solo developer building this out of passion in my spare time. A ⭐ star on GitHub would mean a lot — it keeps the project going. Thank you!

---

## 目录结构

```
MatrixSpy/
├── extension/              # VS Code 扩展主代码
│   ├── README.md           # 中文文档
│   ├── README.en.md        # English docs
│   ├── src/                # TypeScript 源码
│   ├── python/             # Python 后端解析器
│   ├── media/              # 教程文档
│   ├── resources/          # 图标资源
│   ├── package.json
│   └── CHANGELOG.md
├── tests/                  # 单元测试、原生 MAT、宿主及界面验证
└── README.md               # 本文件
```

## 2.0 本地验证

在项目根目录使用 Python 3.11 或 3.13 和 Node.js 22。测试样本为合成数据。

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r extension/python/requirements.txt -r tests/requirements-ci.txt
python -m pytest tests
(cd extension && npm ci && npm run compile && npm run lint && npm test -- --runInBand && npm run package)
node tests/native/verify_bridge.cjs tests/native/fixtures "$(command -v python)"
python tests/roundtrip/verify.py
```

[原生 MATLAB 样本](tests/native/README.md) · [写入、导出和脚本](tests/roundtrip/README.md) · [界面检查](tests/webview/README.md)

## 快速链接

- [中文文档 (extension/README.md)](extension/README.md)
- [English Documentation (extension/README.en.md)](extension/README.en.md)
- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.matrixspy)
- [Open VSX](https://open-vsx.org/extension/maiwulanjiangmaiming/matrixspy)
- [GitHub Issues](https://github.com/MaiwulanjiangMaiming/MatrixSpy/issues)

## License

MIT License
