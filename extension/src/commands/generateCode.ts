import * as path from 'path';
import * as vscode from 'vscode';
import { getDocumentContext, getFileDataCache } from '../extension';
import type { ViewState } from '../types';
import { getUserMessage } from '../utils/errorHandler';
import { fileFingerprint, getActiveFileData } from '../utils/fileContext';
import { palettes } from '../webview/colorMaps';

const tr = (en: string, zh: string) => (vscode.env?.language?.startsWith('zh') ? zh : en);

function selectedPalette(view?: ViewState): number[][] {
    const name = view?.colormap || 'grayscale';
    const custom = vscode.workspace
        .getConfiguration('matrixspy')
        .get<Record<string, number[][]>>('customColormaps', {});
    const colors = custom[name] || palettes[name] || palettes.grayscale;
    if (
        !Array.isArray(colors) ||
        colors.length < 2 ||
        colors.some(
            (row, i) =>
                !Array.isArray(row) ||
                row.length !== 4 ||
                !row.every(Number.isFinite) ||
                row.slice(1).some((n) => n < 0 || n > 255) ||
                (i > 0 && row[0] <= colors[i - 1][0])
        ) ||
        colors[0][0] !== 0 ||
        colors[colors.length - 1][0] !== 1
    ) {
        return palettes[name] || palettes.grayscale;
    }
    return colors;
}

/** Generate a standalone example. Do not require an installed MatrixSpy package. */
export function generatePythonCode(filePath: string, variable: string, view?: ViewState): string {
    const options = {
        axes: view?.axes ?? [0, 1],
        indices: view?.indices ?? [],
        region: view?.region ?? [],
        transform: view?.transform ?? 'none',
        mode: view?.mode ?? 'auto',
        log: view?.logMode ? 1 : 0,
        limits: view?.window ?? []
    };
    return `# MatrixSpy • pip install numpy scipy h5py matplotlib
import warnings
import h5py
import numpy as np
import scipy.io
from scipy import fft, sparse
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap

file = ${JSON.stringify(filePath)}
path = ${JSON.stringify(variable.split('.'))}
view = ${JSON.stringify(options)}
colors = np.asarray(${JSON.stringify(selectedPalette(view))}, dtype=float)


def select(value):
    for field in path[1:]:
        if field.startswith("{") and field.endswith("}"):
            value = value.ravel(order="F")[int(field[1:-1]) - 1]
        else:
            if isinstance(value, np.ndarray) and value.size == 1:
                value = value.item()
            value = getattr(value, field)
    return value


def read():
    if not h5py.is_hdf5(file):
        kwargs = dict(variable_names=[path[0]], struct_as_record=False,
                      chars_as_strings=False, squeeze_me=False)
        value = select(scipy.io.loadmat(file, **kwargs)[path[0]])
        if sparse.issparse(value) or np.iscomplexobj(value):
            return value
        # MATLAB may pack doubles into integer storage. Restore MATLAB class
        # only for real data, since mat_dtype=True discards imaginary parts.
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Casting complex values to real.*")
            return select(scipy.io.loadmat(file, mat_dtype=True, **kwargs)[path[0]])

    with h5py.File(file, "r") as f:
        node = f[path[0]]
        for field in path[1:]:
            if field.startswith("{") and field.endswith("}"):
                refs = node[()].T if "MATLAB_class" in node.attrs else node[()]
                node = f[refs.ravel(order="F")[int(field[1:-1]) - 1]]
            else:
                node = node[field]
        if isinstance(node, h5py.Group):
            return {"fields": list(node), "attributes": dict(node.attrs)}
        label = node.attrs.get("MATLAB_class", b"")
        label = label.decode() if isinstance(label, bytes) else str(label)
        if node.attrs.get("MATLAB_empty", False):
            return {"empty": label, "dimensions": node[()].tolist()}
        if label in ("cell", "char", "struct") or h5py.check_dtype(ref=node.dtype):
            return {"type": label, "shape": node.shape[::-1] if label else node.shape}
        array = np.asarray(node[()])
        if label:
            array = array.T
        if array.dtype.names and set(array.dtype.names) == {"real", "imag"}:
            out = np.empty(array.shape, np.complex64 if array["real"].dtype.itemsize == 4 else np.complex128)
            out.real, out.imag = array["real"], array["imag"]
            return out
        if label == "logical":
            return array.astype(bool)
        return array


data = read()
if sparse.issparse(data):
    print("Sparse matrix", data.shape, data.dtype, "stored values", data.nnz)
elif not isinstance(data, np.ndarray) or data.dtype.kind not in "biufc":
    print(data)
elif not data.size:
    print("Empty array", data.shape, data.dtype)
else:
    print("Shape", data.shape, "dtype", data.dtype)
    array = np.atleast_2d(data)
    rows, cols = view["axes"]
    indices = view["indices"] or [0] * array.ndim
    key = tuple(slice(None) if dim in (rows, cols) else indices[dim] for dim in range(array.ndim))
    plane = array[key]
    if rows > cols:
        plane = plane.T
    if view["transform"] != "none":
        operation = fft.fft2 if view["transform"] == "fft" else fft.ifft2
        plane = fft.fftshift(operation(fft.ifftshift(plane)))
    if view["region"]:
        y, x, h, w = view["region"]
        plane = plane[y:y+h, x:x+w]
    mode = view["mode"]
    if mode == "auto":
        mode = "magnitude" if np.iscomplexobj(plane) else "real"
    image = {"magnitude": np.abs, "phase": np.angle, "imag": np.imag, "real": np.real}[mode](plane)
    if view["log"]:
        image = np.log1p(np.abs(image.astype(float)))
    finite = image[np.isfinite(image)]
    if finite.size:
        print("Finite min, max, mean", finite.min(), finite.max(), finite.mean())
    print("View", view)
    if 1 in image.shape:
        plt.plot(image.ravel())
    else:
        cmap = LinearSegmentedColormap.from_list("matrixspy", list(zip(colors[:, 0], colors[:, 1:] / 255)))
        low, high = view["limits"] or (None, None)
        plt.imshow(image, cmap=cmap, vmin=low, vmax=high, interpolation="nearest")
        plt.colorbar()
    plt.title(".".join(path))
    plt.tight_layout()
    if plt.get_backend().lower() == "agg":
        plt.gcf().canvas.draw()
    else:
        plt.show()
`;
}

function matlabString(s: string): string {
    if (/[\r\n]/.test(s)) {
        throw new Error('MATLAB paths cannot contain line breaks.');
    }
    return "'" + s.replace(/'/g, "''") + "'";
}

export function generateMatlabCode(filePath: string, variable: string, view?: ViewState): string {
    if (
        [view?.axes, view?.indices, view?.region, view?.window].some(
            (values) => values !== undefined && (!Array.isArray(values) || !values.every(Number.isFinite))
        )
    ) {
        throw new Error('Invalid view coordinates.');
    }
    const [top, ...fields] = variable.split('.');
    const axes = (view?.axes || [0, 1]).map((n) => n + 1);
    const indices = (view?.indices || []).map((n) => n + 1);
    const region = view?.region ? [view.region[0] + 1, view.region[1] + 1, ...view.region.slice(2)] : [];
    const colors = selectedPalette(view)
        .map((row) => row.join(' '))
        .join('; ');
    const access = fields.map((field) => {
        const cell = field.match(/^\{([1-9]\d*)\}$/);
        return cell ? `data = data{${cell[1]}};` : `data = data.(${matlabString(field)});`;
    });
    return `% MatrixSpy • dimensions and fixed indices are MATLAB 1-based.
file = ${matlabString(filePath)};
name = ${matlabString(top)};
workspace = load(file, name);
data = workspace.(name);
${access.join('\n')}
displayAxes = [${axes.join(' ')}];
fixedIndices = [${indices.join(' ')}];
region = [${region.join(' ')}];
transform = ${matlabString(view?.transform || 'none')};
mode = ${matlabString(view?.mode || 'auto')};
limits = [${(view?.window || []).join(' ')}];
knots = [${colors}];

if issparse(data)
    disp(size(data))
    disp(nnz(data))
elseif (~isnumeric(data) && ~islogical(data)) || isempty(data)
    disp(data)
else
    n = max([ndims(data), displayAxes, numel(fixedIndices)]);
    if isempty(fixedIndices), fixedIndices = ones(1,n); end
    key = num2cell(fixedIndices);
    key(displayAxes) = {':'};
    plane = data(key{:});
    plane = permute(plane, [displayAxes, setdiff(1:n, displayAxes, 'stable')]);
    if strcmp(transform, 'fft')
        plane = fftshift(fft2(ifftshift(plane)));
    elseif strcmp(transform, 'ifft')
        plane = fftshift(ifft2(ifftshift(plane)));
    end
    if ~isempty(region)
        plane = plane(region(1)+(0:region(3)-1), region(2)+(0:region(4)-1));
    end
    if strcmp(mode,'auto')
        if isreal(plane), mode = 'real'; else, mode = 'magnitude'; end
    end
    switch mode
        case 'magnitude', pixels = abs(plane);
        case 'phase', pixels = angle(plane);
        case 'imag', pixels = imag(plane);
        otherwise, pixels = real(plane);
    end
    ${view?.logMode ? 'pixels = log1p(abs(double(pixels)));' : ''}
    finite = pixels(isfinite(pixels));
    if ~isempty(finite)
        disp([double(min(finite)), double(max(finite)), mean(double(finite))])
    end
    if usejava('desktop')
        if isvector(pixels)
            plot(pixels)
        else
            imagesc(pixels)
            axis image
            colormap(interp1(knots(:,1), knots(:,2:4)/255, linspace(0,1,256)))
            if numel(limits) == 2 && limits(1) < limits(2), clim(limits); end
            colorbar
        end
        title(${matlabString(variable)}, 'Interpreter', 'none')
    end
end
`;
}

export async function generateCodeCommand(): Promise<void> {
    try {
        const active = getActiveFileData(getFileDataCache());
        if (!active) {
            throw new Error(tr('Open a MAT file to generate code.', '请先打开 MAT 文件。'));
        }
        const { filePath, data } = active;
        const context = getDocumentContext(filePath);
        if (!context || context.dirty) {
            throw new Error(tr('Save pending changes before generating code.', '请先保存编辑，再生成代码。'));
        }
        const title = path.basename(filePath);
        const items: (vscode.QuickPickItem & { name: string; view?: ViewState })[] = Object.keys(data).map(
            (name) => ({ name, label: name })
        );
        if (context.view?.variableName) {
            const name = context.view.variableName;
            items.unshift({ label: tr('Current view • ', '当前视图 · ') + name, name, view: context.view });
        }
        const item = await vscode.window.showQuickPick(items, {
            title,
            placeHolder: tr('Choose a variable or the current view', '选择变量或当前视图')
        });
        if (!item) {
            return;
        }
        const language = await vscode.window.showQuickPick(['Python', 'MATLAB'], {
            title,
            placeHolder: tr('Generate an example in…', '选择生成脚本的语言')
        });
        if (!language) {
            return;
        }
        const latest = getDocumentContext(filePath);
        if (
            !latest ||
            latest.dirty ||
            latest.revision !== context.revision ||
            fileFingerprint(filePath) !== context.fingerprint
        ) {
            throw new Error(
                tr('The file changed. Reload before generating code.', '文件已变动，请重新加载后生成代码。')
            );
        }
        const generate = language === 'Python' ? generatePythonCode : generateMatlabCode;
        const doc = await vscode.workspace.openTextDocument({
            language: language.toLowerCase(),
            content: generate(filePath, item.name, item.view)
        });
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
    } catch (error) {
        vscode.window.showErrorMessage(tr('Code generation failed. ', '代码生成失败。') + getUserMessage(error));
    }
}
