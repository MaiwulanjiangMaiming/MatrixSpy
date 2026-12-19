# MatrixSpy

<p align="center">
  <img src="https://raw.githubusercontent.com/MaiwulanjiangMaiming/MatrixSpy/main/extension/resources/Plugin.png" alt="MatrixSpy Logo" width="200"/>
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
  <a href="README.md">中文</a> | <a href="README.en.md">English</a>
</p>

---

MatrixSpy 2.0 在 VS Code 中浏览、比较和编辑 MATLAB `.mat` 文件。支持 v4、Level-5（包括 MATLAB v6、v7 保存的文件）和 v7.3。读取常规文件无需安装 MATLAB。

## 第一次打开

1. 在受信任的工作区中运行 **MatrixSpy → 测试 Python 环境**。需要 VS Code 1.85+、Python 3.10+、NumPy、SciPy、h5py。Excel 导出还需 openpyxl。已验证 Python 3.11 和 3.13。
2. 若缺依赖，在安装向导中选择独立环境，或通过 `matrixspy.pythonPath` 选择已有解释器。向导仅在你选择安装后运行，完成后复检并显示实际路径。优先保存到工作区设置，没有工作区时写入用户设置。
3. 双击文件，或在资源管理器右键选择 **打开 MAT 文件**。也可以按 `Ctrl+Alt+M`。以下快捷键在 macOS 上把 `Ctrl` 换成 `Cmd`。

## 找到要看的数据

初次打开文件时，在左侧 Variables 中选择变量。查看器沿用 1.5.13 的布局。点击「分析工具」可以使用 FFT、线剖面和窗值锁定。二维矩阵可以在这里展开行列轴。向量默认显示 Grid，点击 Chart 切换曲线，按 T 可查看保留原始行列方向的表格。

统计卡片针对当前显示的平面。百分位数使用有限值，超过 65,536 个时会注明估计值和样本量。卡片数字为了便于浏览会舍入，单点取值请看光标读数或表格。

- 在变量栏输入名称或 `type:complex`。展开结构体和 cell，`cells.{2}` 对应 MATLAB 列优先的第 2 个元素。行向量、列向量及单例维度保留原始方向。
- 选择行轴和列轴，再设置其余维度的坐标。界面坐标从 1 开始。左右方向键换帧，空格播放。按 `T` 切换表格，`I` 回图像，`+`、`-` 缩放，`0` 适配窗口，`C` 切换色图。
- 复数可选幅值、相位、实部、虚部。支持中心化 FFT/IFFT、窗宽窗位、直方图、矩形 ROI、线剖面和光标取值。FFT 按完整平面计算，最多 4,194,304 个元素。接近零幅度时，相位可能受浮点误差影响。
- 大图先显示抽样预览。要核对单点，请切换到原始分辨率区域或表格。表格条件支持 `>=1`、`<=1`、`== NaN`。留意搜索范围和统计栏的采样说明。整变量统计分块计数，估计量会标出样本量。

## 对照两份文件

按 `Ctrl+Alt+D`，选择第二份文件。A 为参考。可以调整绝对容差、相对容差和 NaN 策略。默认两项容差为 0，同位置 NaN 相等。形状或类型不同会标记为差异。无法比较与读取失败单独列出。

对于同形状、同类型的数值数组，三幅图同步选轴、切片、缩放、窗值和光标。可选择绝对差、相对差和超差点。超差条件为 `|B − A| > atol + rtol × |A|`。复数差值按原始复数计算。参考值为零时，非零差异的相对值未定义。点击最大差异或非有限值差异按钮定位。

## 编辑与恢复

在 VS Code 的 MatrixSpy 变量树中右键重命名或删除顶层变量，从视图标题添加变量。支持撤销、重做、保存、另存、从磁盘还原和备份恢复。仅支持顶层名称与有限的初始值，不提供任意单元格写回。

首次编辑会保留原始快照，写入会在目标目录生成临时文件，验证后再替换。请预留磁盘空间。检测到外部修改时可选择另存，或通过刷新放弃编辑并重读磁盘。备份恢复后请先核对并保存。重要文件仍建议另存副本。

- v4 只允许新增数值，不能删空。
- 不支持安全改写的大端记录、带子系统数据的文件、冲突名称、符号链接目标或会破坏引用的删除会被拒绝。特殊 MATLAB 对象请使用 MATLAB 处理。
- `Ctrl+Alt+R` 刷新当前文件。若 MATLAB 正在改写文件，请等待它完成再刷新。

## 导出和生成代码

先保存更改。按 `Ctrl+Alt+E` 打开统一的 **导出数据**，选择格式及范围。整变量使用磁盘原值。当前平面遵循选轴、固定坐标、选区和变换。数值导出保留复数分量，图像导出使用显示设置。

| 格式 | 适用范围 |
| --- | --- |
| NPY、HDF5 | 数值数组，保留数据类型、维度和复数。HDF5 使用逻辑轴顺序。 |
| CSV、XLSX | 一张表或一个平面。Excel 以文本保存高精度数值，超过工作表范围时停止。 |
| JSON | 选择完整值或仅元数据。超出 JavaScript 安全范围的整数以字符串保存。 |
| PNG | 指定平面、复数分量、色图和显示范围。最多 16,777,216 个像素。 |

运行 **生成 Python 或 MATLAB 代码** 可生成当前视图示例。Python 绘图需要 Matplotlib。脚本可能先读取所选顶层变量，超大变量优先使用扩展的按需切片和分块导出。

## 配置与限制

- `matrixspy.maxFileSizeMB` 默认 100 MiB，可设为 1–4096。旧设置 `maxDataSize` 仍兼容。上限只控制文件大小，压缩文件解压后可能更大。
- `matrixspy.customColormaps` 接受颜色控制点，例如 `{"myMap":[[0,0,0,0],[1,255,255,255]]}`。
- v7.3 数值数据集支持按区读取。Level-5 压缩变量可能需解压完整变量。预览达到预算时会延后读取数值或显示限制说明。
- 扩展不发送使用遥测。最近文件路径保存在本地 VS Code 状态中。

[反馈问题](https://github.com/MaiwulanjiangMaiming/MatrixSpy/issues) · [MIT 许可证](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/LICENSE)

> 💡 我是个人开发者，纯靠兴趣维护这个项目。如果 MatrixSpy 对你有帮助，希望能动动发财的小手点个 ⭐ Star，这是对我最大的鼓励，谢谢！
