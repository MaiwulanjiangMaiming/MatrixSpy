function verify_matlab()
% Run only from verify.py in its temporary workspace.
labels = {'4','6','7','73','exact'};
for i = 1:numel(labels)
    expected = load(['native' labels{i} '.mat']);
    actual = load(['saved' labels{i} '.mat']);
    expected.renamedColumn = expected.col;
    expected = rmfield(expected, {'col','row'});
    expected.zero = 0;
    assert(isequaln(expected, actual));
    names = fieldnames(expected);
    for k = 1:numel(names)
        a = expected.(names{k});
        b = actual.(names{k});
        assert(strcmp(class(a), class(b)));
        assert(isequal(size(a),size(b)) && issparse(a)==issparse(b) && isreal(a)==isreal(b));
    end
end
assert(H5F.is_hdf5('saved73.mat'));
manifest = jsondecode(fileread('scripts.json'));
for i = 1:numel(manifest)
    check_script(manifest(i));
end
fprintf('MATLAB verified 5 saved MAT files and ran %d generated scripts.\n', numel(manifest));
end

function check_script(entry)
evalc(['run(''' entry.stem '.m'')']);
if strcmp(entry.variable,'echo')
    assert(isequal(size(plane), [10,13]));
    if strcmp(transform,'none')
        assert(isequal(plane, squeeze(data(3:15,8,2:11)).'));
    else
        assert(all(isfinite(pixels(:))));
    end
elseif strcmp(entry.variable,'cells.{2}')
    assert(data == 21);
elseif strcmp(entry.variable,'mask')
    assert(islogical(data));
end
end
