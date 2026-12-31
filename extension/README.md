<h1 align="center">
  <img src="https://raw.githubusercontent.com/MaiwulanjiangMaiming/MatrixSpy/main/extension/resources/Plugin.png" alt="MatrixSpy Logo" width="104" />
  <br />
  MatrixSpy
</h1>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.matrixspy"><img src="https://img.shields.io/badge/VS%20Code-Marketplace-007ACC" alt="VS Code Marketplace" height="20" /></a>
  <a href="https://open-vsx.org/extension/maiwulanjiangmaiming/matrixspy"><img src="https://img.shields.io/open-vsx/v/maiwulanjiangmaiming/matrixspy?label=Open%20VSX&amp;color=5B4397" alt="Open VSX version" height="20" /></a>
  <a href="https://github.com/MaiwulanjiangMaiming/MatrixSpy"><img src="https://img.shields.io/badge/GitHub-MatrixSpy-181717?logo=github" alt="GitHub repository" height="20" /></a>
  <a href="https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="License: MITNC-1.0" height="20" /></a>
</p>

<p align="center"><a href="https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/README.md">English</a></p>

**在 VS Code 里直接打开 MATLAB `.mat` 文件，无需安装 MATLAB。** 展开结构体查看变量，逐帧浏览多维数组，或者对比两次实验，直接定位变化最大的元素。

![MatrixSpy 变量列表和复数波场的幅值图，使用 Viridis 色图](https://raw.githubusercontent.com/MaiwulanjiangMaiming/MatrixSpy/main/docs/images/matrixspy-viewer.png)

## 打开第一个 MAT 文件

1. 在 VS Code 1.85 或更高版本中安装 **MatrixSpy**。打开受信任的工作区，在命令面板运行 **测试 Python 环境**。
2. 如果检查未通过，选择 **显示安装向导 → 安装依赖** 创建独立环境。也可以在 `matrixspy.pythonPath` 指定已有的 Python 3.10+ 解释器，环境中需装有 NumPy、SciPy 和 h5py。
3. 在资源管理器打开 `.mat`，从左侧变量列表选中一个变量。试试输入 `type:complex` 筛选复数数组，再切换幅值和相位。

支持 MAT v4、Level-5（含 v6、v7）和 v7.3。文件大小上限默认 **100 MiB**，可在 `matrixspy.maxFileSizeMB` 调整。

| 想做什么 | 怎么操作 |
| --- | --- |
| 查找嵌套数据 | 展开结构体或元胞数组。索引和 MATLAB 一样，从 1 开始。 |
| 切换表格与图像 | 按 **T** 看表格，按 **I** 看图像。向量还可以切到 **Chart** 看曲线。 |
| 逐帧查看多维数组 | 选择行轴和列轴，用方向键切帧，按空格播放。 |
| 检查局部数据 | 拖出矩形看区域统计，或在分析工具里选 **线剖面** 后画一条线。 |
| 查看频域 | 在分析工具中对当前平面做中心化 FFT 或 IFFT。 |
| 缩放或换色 | 按 **+** 或 **−** 缩放，**0** 适应窗口，**C** 切换色图。 |

大数组可能先显示采样预览。要核对精确值，请在原分辨率区域查看。统计卡片对应当前显示的平面。

## 找出两次实验的差异

先打开参考文件 **A**，按 **Ctrl+Alt+D**（macOS 为 **⌘+Option+D**）选择文件 **B**。在变量旁点 **查看差异**，再点 **定位最大差异**，就能定位差异最大的元素。

![两个合成波场及其绝对差值图，圆圈标出了三个面板中的对应位置](https://raw.githubusercontent.com/MaiwulanjiangMaiming/MatrixSpy/main/docs/images/matrixspy-diff.png)

左边和中间的波场看起来几乎相同，右边的差值图能看出两处局部变化。调整绝对容差和相对容差，可以滤掉细小的数值误差。

## 编辑、导出与复现

- **编辑变量**　在 VS Code 变量视图中添加、重命名或删除顶层变量。用“另存为”保留原件。单个数组元素只读。
- **导出数据**　保存修改后运行 **导出数据**。数组可选 NPY、HDF5，表格可选 CSV、XLSX，数值或元数据可选 JSON，当前画面可导出为 PNG。导出 XLSX 需要 `openpyxl`。
- **复现分析**　运行 **生成 Python 或 MATLAB 代码**，把当前视图的操作带到脚本里。

[格式、限制与设置](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/docs/guide.zh-CN.md) · [大数组](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/docs/guide.zh-CN.md#大数组) · [更新记录](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/CHANGELOG.md) · [反馈问题](https://github.com/MaiwulanjiangMaiming/MatrixSpy/issues)

## 我的其他 VS Code 扩展

| 扩展 | 什么时候用 | 安装 |
| --- | --- | --- |
| [NiftiSpy](https://github.com/MaiwulanjiangMaiming/NiftiSpy) | 用三个联动切面查看导出的实数 3D 或 4D `.npy` 数组，也能与 NIfTI 影像对照。 | [VS Code](https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.niftispy) · [Open VSX](https://open-vsx.org/extension/maiwulanjiangmaiming/niftispy) |
| [Project Manager X Pro](https://github.com/MaiwulanjiangMaiming/Project-Manager-X) | 切换实验工作区，把下次要做的事记在项目快照里。 | [VS Code](https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.project-manager-x) · [Open VSX](https://open-vsx.org/extension/maiwulanjiangmaiming/project-manager-x) |

## 许可

本项目的原创内容采用 [MIT + NO CLAUDE（MITNC-1.0）](https://github.com/the-shop/mitnc/blob/v1.0/LICENSE)。本许可不向 Anthropic、其关联公司及第 2 条所列的其他排除方授予权利。独立用户仍可为自己的用途选择工具。

[此前已授权的版本](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/edfed57bc9eedab52c049c9753b1b8b885d573e7/LICENSE)继续适用原许可，第三方组件保留各自的许可。

[许可全文](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/LICENSE) · Maiwulanjiang Maiming
