function assertPanelCount(n)
%ASSERTPANELCOUNT Refuse more panels than MATLAB's browser can draw.
%
%   Every panel has its own WebGL context. The browser embedded in MATLAB on
%   Windows keeps 80 of them and drops the oldest for a new one. Where the
%   limit is lower, openTiles warns about the panels that were dropped.

    limit = 80;
    if n > limit
        error('niivue:tooManyPanels', ...
            ['Cannot open %d images side by side: one viewer draws at most ' ...
             '%d panels. Open them in groups.'], n, limit);
    end
end
