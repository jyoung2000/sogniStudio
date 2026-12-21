// One worker per selection. WORKERFS reads only the necessary slices of the
// local MP4. No network media, external tracks, audio, captions or file names.
importScripts('ffmpeg-core.js')

self.onmessage = async ({data:{file,start,duration,limit}}) => {
  try {
    const core = await createFFmpegCore({wasmBinary:await (await fetch('ffmpeg-core.wasm')).arrayBuffer()})
    const fs = core.FS
    fs.mkdir('/raw')
    fs.mount(fs.filesystems.WORKERFS,{blobs:[{name:'source.mp4',data:file}]},'/raw')
    fs.mkdir('/frames')

    // Keep original presentation times, including variable-rate gaps. An
    // output -t alone lets the filter see extra frames. Trim before logging.
    const times = []
    core.setLogger(({message}) => {
      const m = message.match(/^\[Parsed_showinfo_\d+ @ \S+\]\s+n:\s*(\d+)\s+pts:\s*-?\d+\s+pts_time:\s*([\d.e+-]+)/i)
      if (!m) return
      if (+m[1] !== times.length) throw Error('The video changed format. Try a smaller selection.')
      times.push(+m[2])
      if (times.length%30 === 0) postMessage({progress:times.length})
    })
    const box = "scale=w='min(iw,512)':h='min(ih,512)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    const status = core.exec(
      '-hide_banner','-nostats','-xerror','-threads','1','-filter_threads','1',
      '-protocol_whitelist','file','-f','mov','-enable_drefs','0','-use_absolute_path','0',
      '-ss',String(start),'-i','/raw/source.mp4','-map','0:V:0','-map_metadata','-1','-map_chapters','-1','-an',
      '-vf','trim=end='+duration+','+box+',setsar=1,showinfo=checksum=0',
      '-threads','1','-c:v','mjpeg','-q:v','5','-fps_mode','passthrough',
      '-frames:v',String(limit+1),'-f','image2','/frames/%04d.jpg'
    )
    if (times.length>limit) throw Error('More than '+limit+' frames. Select a shorter range or use sampling.')
    const names = fs.readdir('/frames').filter(name => name.endsWith('.jpg')).sort()
    if (status || !names.length || names.length!==times.length ||
        times.some((t,i) => !Number.isFinite(t) || t<0 || t>=duration || t<times[i-1])) {
      throw Error('Cannot verify every frame. Try a shorter range in an H.264 MP4.')
    }
    const frames = names.map((name,index) => {
      const path = '/frames/'+name
      const jpeg = new Blob([fs.readFile(path)],{type:'image/jpeg'})
      fs.unlink(path)
      return {file:jpeg,time:start+times[index]}
    })
    postMessage({frames})
  } catch (e) {
    postMessage({error:e.message || 'Could not decode this MP4. Try sampling.'})
  }
}
