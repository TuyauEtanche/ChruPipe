package com.chrupipe

import com.chrupipe.routes.proxyAddressAllowed
import com.chrupipe.routes.proxyClient
import com.chrupipe.routes.proxyResolveHost
import com.chrupipe.routes.proxyUrlGuard
import com.chrupipe.routes.newProxyHttpClient
import io.ktor.client.HttpClient

/**
 * Lets a test reach a loopback upstream: the early URL check and the connect-time address policy
 * (ProxyDns and PeerGuard) are both opened, and everything is restored afterwards. [client] and
 * [resolve] let a test swap the proxy client (timeouts, test CA) and the name resolution.
 */
internal inline fun <T> allowLoopbackProxy(
    client: HttpClient? = null,
    noinline resolve: ((String) -> List<java.net.InetAddress>)? = null,
    block: () -> T,
): T {
    val g = proxyUrlGuard; val a = proxyAddressAllowed; val r = proxyResolveHost; val c = proxyClient
    proxyUrlGuard = { true }
    proxyAddressAllowed = { true }
    if (resolve != null) proxyResolveHost = resolve
    if (client != null) proxyClient = client
    try {
        return block()
    } finally {
        proxyUrlGuard = g; proxyAddressAllowed = a; proxyResolveHost = r
        if (client != null) { proxyClient = c; client.close() }
    }
}
