using NAudio.Wave;

internal static class Program
{
    private static int Main()
    {
        try
        {
            using var capture = new WasapiLoopbackCapture();
            var input = new BufferedWaveProvider(capture.WaveFormat)
            {
                DiscardOnBufferOverflow = true,
                ReadFully = false,
            };
            using var resampler = new MediaFoundationResampler(input, new WaveFormat(16000, 16, 1))
            {
                ResamplerQuality = 60,
            };
            using var output = Console.OpenStandardOutput();
            using var stopped = new ManualResetEventSlim();
            var gate = new object();
            var bytes = new byte[4096];
            Exception? failure = null;

            capture.DataAvailable += (_, args) =>
            {
                try
                {
                    lock (gate)
                    {
                        input.AddSamples(args.Buffer, 0, args.BytesRecorded);
                        int count;
                        while ((count = resampler.Read(bytes, 0, bytes.Length)) > 0)
                        {
                            output.Write(bytes, 0, count);
                        }
                        output.Flush();
                    }
                }
                catch (Exception error)
                {
                    failure = error;
                    stopped.Set();
                    capture.StopRecording();
                }
            };
            capture.RecordingStopped += (_, args) =>
            {
                failure ??= args.Exception;
                stopped.Set();
            };

            capture.StartRecording();
            stopped.Wait();
            if (failure is not null)
            {
                Console.Error.WriteLine($"WASAPI capture failed: {failure.Message}");
                return 1;
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine($"Could not initialize WASAPI loopback: {error.Message}");
            return 1;
        }
    }
}
