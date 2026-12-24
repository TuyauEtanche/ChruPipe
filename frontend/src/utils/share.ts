/** Shares a video's original page: the phone's share sheet, or else a copy of the link */
import type { VideoModel } from '../types'
import { copyText } from './copyText'

/** The video's own page, not a StaveCast link: that only works at home */
export function shareUrl(video: Pick<VideoModel, 'id' | 'url' | 'service'>): string {
  return video.service === 'youtube' || !video.service ? `https://www.youtube.com/watch?v=${video.id}` : video.url
}

/** 'failed' means the link couldn't be copied; copyText has then shown it to be copied by hand */
export type ShareResult = 'shared' | 'cancelled' | 'copied' | 'failed'

/** Call this straight from the tap: Safari refuses a share sheet or a copy asked for later */
export async function shareVideo(video: Pick<VideoModel, 'id' | 'url' | 'service' | 'title'>): Promise<ShareResult> {
  const url = shareUrl(video)
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: video.title, url })
      return 'shared'
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled'
    }
  }
  return await copyText(url) ? 'copied' : 'failed'
}
