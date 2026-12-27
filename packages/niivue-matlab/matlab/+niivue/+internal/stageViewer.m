function sessionDir = stageViewer()
%STAGEVIEWER Create a per-viewer folder holding a copy of the viewer page.
%
%   MATLAB serves the folder containing HTMLSource to the embedded browser, so
%   that folder is also where data files have to land. Serving the installed
%   package directly would mean writing scratch files into the installation, so
%   each viewer gets its own temporary copy instead.

    sweepStaleSessions();

    src = niivue.internal.viewerPage();
    sessionDir = [tempname '_niivue'];
    mkdir(sessionDir);
    copyfile(src, fullfile(sessionDir, 'index.html'));
end

function sweepStaleSessions()
%SWEEPSTALESESSIONS Delete session folders left behind by earlier viewers.
%
%   The Bridge removes its own folder on destruction, but a destructor does not
%   always run - MATLAB exiting under -batch, or a hard stop, leaves the folder
%   behind. Sweeping on the way in is the reliable half of the pair.
%
%   Only folders older than a week are touched, since a younger one may belong
%   to a viewer that is still open.

    try
        entries = dir(fullfile(tempdir, '*_niivue'));
    catch
        return
    end

    cutoff = now - 7; %#ok<TNOW1>  days; matches dir().datenum
    for k = 1:numel(entries)
        e = entries(k);
        if ~e.isdir || e.datenum > cutoff
            continue
        end
        try %#ok<TRYNC>
            rmdir(fullfile(e.folder, e.name), 's');
        end
    end
end
