function create_cases(output)
% Generate synthetic, asymmetric MATLAB fixtures in an empty directory.
if ~isfolder(output)
    mkdir(output);
end
files = {'native4.mat', 'native6.mat', 'native7.mat', 'native73.mat'};
for k = 1:numel(files)
    assert(~isfile(fullfile(output, files{k})), 'Refusing to overwrite a fixture.');
end
[x,y,z] = ndgrid(0:30,0:40,0:42);
vol = double(x*1763+y*43+z);
D = struct('vol',vol);
echo = complex(single(vol),single(vol+10));
col = (1:3)';
row = 1:3;
mask = logical([1,0;0,1]);
a = single(1.25);
empty = zeros(0,5);
cube = ones(2,1,3,4);
cells = {11,12;21,22};
S = speye(10);
plane = vol(:,:,1);
save(fullfile(output,files{1}),'plane','col','row','-v4');
keys = {'vol','D','echo','col','row','mask','a','empty','cube','cells','S'};
save(fullfile(output,files{2}),keys{:},'-v6');
save(fullfile(output,files{3}),keys{:},'-v7');
save(fullfile(output,files{4}),keys{:},'-v7.3');
end
