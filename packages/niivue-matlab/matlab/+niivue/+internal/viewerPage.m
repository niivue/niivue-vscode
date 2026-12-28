function p = viewerPage()
%VIEWERPAGE Absolute path to the built single-file viewer.
%
%   Resolved relative to this file so the package works from a plain addpath as
%   well as from an installed toolbox.

    here = fileparts(mfilename('fullpath'));     % .../+niivue/+internal
    root = fileparts(fileparts(here));           % the folder on the path
    p = fullfile(root, 'dist', 'index.html');    % installed toolbox
    if ~isfile(p)
        p = fullfile(fileparts(root), 'dist', 'index.html');    % source checkout
    end

    if ~isfile(p)
        error('niivue:viewerMissing', ...
            ['The viewer bundle is missing.\n' ...
             'Expected: %s\n\n' ...
             'If you are working from a source checkout, build it first:\n' ...
             '    pnpm --filter @niivue/matlab build'], p);
    end
end
