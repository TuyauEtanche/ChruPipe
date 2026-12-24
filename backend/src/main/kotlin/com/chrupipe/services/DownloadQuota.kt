package com.chrupipe.services

import com.chrupipe.database.repositories.DownloadRepository
import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.models.DownloadUsage
import com.chrupipe.models.UserModel
import com.chrupipe.util.resolveDownloadsDir
import java.io.File
import java.util.concurrent.ConcurrentHashMap

class DownloadNotAllowedException(message: String) : Exception(message)

/**
 * Who may download, and how much space their downloads may use.
 *
 * Usage is measured from the files themselves: everything in the profile's
 * own downloads folder (finished files, partial ones and ffmpeg's temporary
 * files while merging) plus any older downloads stored elsewhere.
 */
object DownloadQuota {

    private const val MB = 1024L * 1024L
    private const val CHECK_INTERVAL_MS = 2000L
    private val lastChecked = ConcurrentHashMap<Int, Long>()

    fun userFolder(userId: Int): File = File(resolveDownloadsDir(), "user-$userId")

    fun usedBytes(userId: Int): Long {
        val folder = userFolder(userId)
        val inFolder = folder.walkTopDown().filter { it.isFile }.sumOf { it.length() }
        val elsewhere = DownloadRepository.filePaths(userId)
            .map(::File)
            .filter { it.isFile && !it.canonicalPath.startsWith(folder.canonicalPath + File.separator) }
            .sumOf { it.length() }
        return inFolder + elsewhere
    }

    fun usage(user: UserModel) = DownloadUsage(
        canDownload = user.canDownload,
        usedBytes = usedBytes(user.id),
        quotaBytes = user.downloadQuotaMb?.times(MB)
    )

    /** Throws if this user may not start a download right now */
    fun checkCanStart(user: UserModel) {
        if (!user.canDownload) throw DownloadNotAllowedException("Downloads are turned off for your profile")
        val quota = user.downloadQuotaMb?.times(MB) ?: return
        if (usedBytes(user.id) >= quota) {
            throw DownloadNotAllowedException("You've reached your download limit. Delete some downloads to make room.")
        }
    }

    /**
     * Called while a download is running. Throws if its owner went over their
     * limit or had downloads turned off; checked at most every 2 seconds.
     */
    fun checkWhileDownloading(downloadId: Int) {
        val now = System.currentTimeMillis()
        val previous = lastChecked[downloadId]
        if (previous != null && now - previous < CHECK_INTERVAL_MS) return
        val owner = DownloadRepository.ownerOf(downloadId)?.let(UserRepository::getById) ?: return
        if (!owner.canDownload) throw DownloadNotAllowedException("Downloads were turned off for this profile")
        val quota = owner.downloadQuotaMb?.times(MB)
        if (quota != null && usedBytes(owner.id) > quota) throw DownloadNotAllowedException("Download limit reached")
        // Only now: a check that couldn't read the database is tried again at once
        lastChecked[downloadId] = now
    }

    fun finished(downloadId: Int) {
        lastChecked.remove(downloadId)
    }
}
