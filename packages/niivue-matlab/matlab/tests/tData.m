classdef tData < matlab.unittest.TestCase
    %TDATA Unit tests for the data path. No viewer, no display required.

    properties
        TempDir
    end

    methods (TestMethodSetup)
        function makeTempDir(tc)
            tc.TempDir = [tempname '_tdata'];
            mkdir(tc.TempDir);
            tc.addTeardown(@() rmdir(tc.TempDir, 's'));
        end
    end

    methods (Test)
        function writesReadableNiftiHeader(tc)
            % A NIfTI-1 single file must start with sizeof_hdr 348 and carry
            % the "n+1" magic at offset 344.
            p = fullfile(tc.TempDir, 'v.nii');
            niivue.internal.writeNifti(p, int16(zeros(4, 5, 6)), [2 2 2]);

            fid = fopen(p, 'r', 'l');
            tc.addTeardown(@() fclose(fid));
            tc.verifyEqual(fread(fid, 1, 'int32'), 348, 'sizeof_hdr must be 348');

            fseek(fid, 344, 'bof');
            tc.verifyEqual(char(fread(fid, 3, 'uint8')'), 'n+1', 'magic must be n+1');
        end

        function writesCorrectDimsAndVoxelSize(tc)
            p = fullfile(tc.TempDir, 'v.nii');
            niivue.internal.writeNifti(p, single(zeros(7, 8, 9)), [1.5 2 2.5]);

            fid = fopen(p, 'r', 'l');
            tc.addTeardown(@() fclose(fid));
            fseek(fid, 40, 'bof');
            dim = fread(fid, 8, 'int16');
            tc.verifyEqual(dim(1), 3, 'rank should be 3 for a 3-D array');
            tc.verifyEqual(dim(2:4)', [7 8 9], 'dims must match the array');

            fseek(fid, 76, 'bof');
            pixdim = fread(fid, 8, 'single');
            tc.verifyEqual(pixdim(2:4)', [1.5 2 2.5], 'AbsTol', 1e-6);
        end

        function roundTripsVoxelData(tc)
            p = fullfile(tc.TempDir, 'v.nii');
            data = int16(reshape(1:60, 3, 4, 5));
            niivue.internal.writeNifti(p, data, [1 1 1]);

            fid = fopen(p, 'r', 'l');
            tc.addTeardown(@() fclose(fid));
            fseek(fid, 352, 'bof');
            back = fread(fid, numel(data), 'int16');
            tc.verifyEqual(reshape(back, size(data)), double(data));
        end

        function marks4dVolumesAsRank4(tc)
            p = fullfile(tc.TempDir, 'v.nii');
            niivue.internal.writeNifti(p, single(zeros(3, 3, 3, 5)), [1 1 1]);
            fid = fopen(p, 'r', 'l');
            tc.addTeardown(@() fclose(fid));
            fseek(fid, 40, 'bof');
            dim = fread(fid, 8, 'int16');
            tc.verifyEqual(dim(1), 4);
            tc.verifyEqual(dim(5), 5, 'the 4th dimension must carry the frame count');
        end

        function rejectsFiveDimensionalInput(tc)
            p = fullfile(tc.TempDir, 'v.nii');
            tc.verifyError(@() niivue.internal.writeNifti(p, zeros(2,2,2,2,2), [1 1 1]), ...
                'niivue:tooManyDims');
        end

        function rejectsComplexArrays(tc)
            p = fullfile(tc.TempDir, 'v.nii');
            Y = complex(ones(4, 4, 4), 2);
            write = @() niivue.internal.writeNifti(p, Y, [1 1 1]);
            tc.verifyError(write, 'niivue:complexData');
            tc.verifyFalse(isfile(p));
            try
                write();
            catch err
                for f = ["abs" "angle" "real" "imag"]
                    tc.verifySubstring(err.message, char(f));
                end
            end
        end

        function rejectsDimensionsNiftiCannotStore(tc)
            p = fullfile(tc.TempDir, 'v.nii');
            niivue.internal.writeNifti(p, zeros(32767, 1, 'uint8'), [1 1 1]);
            tc.verifyTrue(isfile(p));
            tc.verifyError(@() niivue.internal.writeNifti(p, zeros(32768, 1, 'uint8'), [1 1 1]), ...
                'niivue:arrayTooLarge');
            tc.verifyError(@() niivue.internal.writeNifti(p, zeros(1, 1, 1, 32768, 'uint8'), [1 1 1]), ...
                'niivue:arrayTooLarge');
        end

        function publishStagesFilesAsBin(tc)
            % The static route serves an allowlist; .nii and .nii.gz 404, so
            % everything is staged as .bin with the real name carried alongside.
            src = fullfile(tc.TempDir, 'brain.nii.gz');
            fid = fopen(src, 'w'); fwrite(fid, uint8(1:10)); fclose(fid);

            ref = niivue.internal.publish(tc.TempDir, src);
            tc.verifyTrue(endsWith(ref.url, '.bin'), 'staged file must be .bin');
            tc.verifyEqual(ref.name, 'brain.nii.gz', ...
                'the real filename must survive: NiiVue picks its reader from it');
            tc.verifyTrue(isfile(fullfile(tc.TempDir, ref.url)));

            ref = niivue.internal.publish(tc.TempDir, src, Name="Subject 1");
            tc.verifyEqual(ref.name, 'Subject 1');
            tc.verifyEqual(ref.file, 'brain.nii.gz');
        end

        function qformAndSformAgreeOnTheOrigin(tc)
            p = fullfile(tc.TempDir, 'v.nii');
            niivue.internal.writeNifti(p, single(zeros(3, 5, 7)), [2 2 2]);
            fid = fopen(p, 'r', 'l');
            tc.addTeardown(@() fclose(fid));
            fseek(fid, 268, 'bof');
            tc.verifyEqual(fread(fid, 3, 'single')', [-2 -4 -6]);
            srow = fread(fid, [4 3], 'single');
            tc.verifyEqual(srow(4, :), [-2 -4 -6]);
        end

        function publishWritesArraysAsNifti(tc)
            ref = niivue.internal.publish(tc.TempDir, single(zeros(4,4,4)), VoxelSize=[3 3 3]);
            tc.verifyEqual(ref.name, 'volume.nii');
            fid = fopen(fullfile(tc.TempDir, ref.url), 'r', 'l');
            tc.addTeardown(@() fclose(fid));
            tc.verifyEqual(fread(fid, 1, 'int32'), 348);
        end

        function publishRejectsUnknownInput(tc)
            tc.verifyError(@() niivue.internal.publish(tc.TempDir, {1, 2}), ...
                'niivue:unsupportedInput');
        end

        function publishReportsMissingFileClearly(tc)
            tc.verifyError(@() niivue.internal.publish(tc.TempDir, "no-such-file.nii"), ...
                'niivue:fileNotFound');
        end

        function stagingSweepsOldSessionsButSparesRecentOnes(tc)
            % Session folders leak when a destructor does not run - MATLAB
            % exiting under -batch, for instance - so staging sweeps on the way
            % in. Anything recent may belong to a live viewer and must survive.
            old = fullfile(tempdir, ['zz' char(randi([97 122], 1, 8)) '_niivue']);
            mkdir(old);
            tc.addTeardown(@() rmdirIfPresent(old));
            java.io.File(old).setLastModified(java.lang.System.currentTimeMillis() - 8*86400*1000);

            recent = fullfile(tempdir, ['zz' char(randi([97 122], 1, 8)) '_niivue']);
            mkdir(recent);
            tc.addTeardown(@() rmdirIfPresent(recent));

            d = niivue.internal.stageViewer();
            tc.addTeardown(@() rmdirIfPresent(d));

            tc.verifyFalse(isfolder(old), 'an old session folder must go');
            tc.verifyTrue(isfolder(recent), 'a fresh session folder must survive');
        end

        function resolveFilesAcceptsTheUsualMatlabShapes(tc)
            a = fullfile(tc.TempDir, 'a.nii');
            b = fullfile(tc.TempDir, 'b.nii');
            niivue.internal.writeNifti(a, int16(zeros(2,2,2)), [1 1 1]);
            niivue.internal.writeNifti(b, int16(zeros(2,2,2)), [1 1 1]);

            tc.verifyNumElements(niivue.internal.resolveFiles(string(a)), 1);
            tc.verifyNumElements(niivue.internal.resolveFiles([string(a) string(b)]), 2);
            tc.verifyNumElements(niivue.internal.resolveFiles({a, b}), 2);
            tc.verifyNumElements(niivue.internal.resolveFiles(fullfile(tc.TempDir, '*.nii')), 2);
            tc.verifyNumElements(niivue.internal.resolveFiles(tc.TempDir), 2, ...
                'a folder should yield the images inside it');
            tc.verifyNumElements(niivue.internal.resolveFiles(dir(fullfile(tc.TempDir, '*.nii'))), 2, ...
                'dir() output should be accepted directly');
        end

        function resolveFilesSortsExpandedMatches(tc)
            % A loop over subjects should come out in a predictable order.
            for name = ["c.nii" "a.nii" "b.nii"]
                niivue.internal.writeNifti(fullfile(tc.TempDir, name), int16(zeros(2,2,2)), [1 1 1]);
            end
            got = niivue.internal.resolveFiles(fullfile(tc.TempDir, '*.nii'));
            [~, names, exts] = arrayfun(@fileparts, got, 'UniformOutput', false);
            tc.verifyEqual(string(names) + string(exts), ["a.nii" "b.nii" "c.nii"]);
        end

        function resolveFilesReportsBadInputClearly(tc)
            tc.verifyError(@() niivue.internal.resolveFiles(fullfile(tc.TempDir, 'nope*.nii')), ...
                'niivue:noMatch');
            tc.verifyError(@() niivue.internal.resolveFiles("definitely-not-here.nii"), ...
                'niivue:fileNotFound');
            tc.verifyError(@() niivue.internal.resolveFiles(dir(fullfile(tc.TempDir, 'nope*'))), ...
                'niivue:noFiles');
        end

        function viewerPageResolves(tc)
            % Guards the packaging layout: the class must find dist/index.html
            % from wherever it is installed.
            p = niivue.internal.viewerPage();
            tc.verifyTrue(isfile(p));
            tc.verifyTrue(endsWith(p, 'index.html'));
        end
    end
end

function rmdirIfPresent(d)
    if isfolder(d)
        try %#ok<TRYNC>
            rmdir(d, 's');
        end
    end
end
