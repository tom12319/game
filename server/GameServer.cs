using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace FalsusChuniServer
{
    class WsClient
    {
        public TcpClient Tcp;
        public NetworkStream Stream;
        public readonly object WriteLock = new object();
        public string Role = "unknown"; // "game" | "controller" | "unknown"
        public volatile bool Closed = false;
    }

    class IpEntry
    {
        public string Ip;
        public string Name;
        public int Priority;
    }

    class Program
    {
        private const string WsMagic = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        private static string _rootDir;
        private static int _port = 8080;
        private static readonly object _clientsLock = new object();
        private static readonly List<WsClient> _clients = new List<WsClient>();
        private static volatile string _lastGameStateJson = null;

        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".htm",  "text/html; charset=utf-8" },
            { ".js",   "application/javascript; charset=utf-8" },
            { ".mjs",  "application/javascript; charset=utf-8" },
            { ".css",  "text/css; charset=utf-8" },
            { ".json", "application/json; charset=utf-8" },
            { ".svg",  "image/svg+xml" },
            { ".png",  "image/png" },
            { ".jpg",  "image/jpeg" },
            { ".jpeg", "image/jpeg" },
            { ".gif",  "image/gif" },
            { ".webp", "image/webp" },
            { ".ico",  "image/x-icon" },
            { ".mp3",  "audio/mpeg" },
            { ".wav",  "audio/wav" },
            { ".ogg",  "audio/ogg" },
            { ".m4a",  "audio/mp4" },
            { ".flac", "audio/flac" },
            { ".txt",  "text/plain; charset=utf-8" },
            { ".woff2","font/woff2" }
        };

        static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            bool openBrowser = true;
            int requestedPort = 8080;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--no-open") openBrowser = false;
                else if (args[i] == "--port" && i + 1 < args.Length)
                {
                    int p;
                    if (int.TryParse(args[i + 1], out p) && p > 0 && p < 65536)
                    {
                        requestedPort = p;
                        i++;
                    }
                }
                else if (args[i] == "--root" && i + 1 < args.Length)
                {
                    _rootDir = Path.GetFullPath(args[i + 1]);
                    i++;
                }
            }

            if (string.IsNullOrEmpty(_rootDir))
            {
                string exeDir = AppDomain.CurrentDomain.BaseDirectory;
                string parent = Directory.GetParent(exeDir.TrimEnd('\\', '/')).FullName;
                if (File.Exists(Path.Combine(exeDir, "index.html")))
                    _rootDir = Path.GetFullPath(exeDir);
                else if (File.Exists(Path.Combine(parent, "index.html")))
                    _rootDir = Path.GetFullPath(parent);
                else
                    _rootDir = Path.GetFullPath(Directory.GetCurrentDirectory());
            }

            if (!_rootDir.EndsWith(Path.DirectorySeparatorChar.ToString()))
                _rootDir += Path.DirectorySeparatorChar;

            TcpListener listener = StartListener(requestedPort);
            if (listener == null)
            {
                Console.WriteLine("[錯誤] 無法綁定連接埠 " + requestedPort + " ~ " + (requestedPort + 10));
                return 1;
            }

            List<IpEntry> ips = GetLocalIps();
            string pcUrl = "http://localhost:" + _port + "/";
            string primaryIp = ips.Count > 0 ? ips[0].Ip : "127.0.0.1";
            string primaryControllerUrl = "http://" + primaryIp + ":" + _port + "/controller.html";

            Console.WriteLine("============================================================");
            Console.WriteLine("  FALSUS // CHUNI 手機外設控制器伺服器 已啟動");
            Console.WriteLine("============================================================");
            Console.WriteLine("  專案目錄： " + _rootDir);
            Console.WriteLine("  電腦遊戲： " + pcUrl);
            Console.WriteLine("  手機控制： " + primaryControllerUrl);
            if (ips.Count > 1)
            {
                Console.WriteLine("  其他可用區網位址：");
                foreach (IpEntry entry in ips)
                {
                    Console.WriteLine("    - http://" + entry.Ip + ":" + _port + "/controller.html  (" + entry.Name + ")");
                }
            }
            Console.WriteLine("------------------------------------------------------------");
            Console.WriteLine("  提示：");
            Console.WriteLine("  1. 請確認手機與電腦連接同一個 Wi-Fi 或手機熱點");
            Console.WriteLine("  2. 若出現 Windows 防火牆提示，請勾選「私人網路」並允許存取");
            Console.WriteLine("  3. 若學校/公共 Wi-Fi 阻擋裝置互連，請改開手機熱點讓電腦連上");
            Console.WriteLine("  4. 關閉此視窗即可停止伺服器");
            Console.WriteLine("============================================================");

            if (openBrowser)
            {
                try
                {
                    Process.Start(new ProcessStartInfo(pcUrl) { UseShellExecute = true });
                }
                catch { }
            }

            while (true)
            {
                try
                {
                    TcpClient tcp = listener.AcceptTcpClient();
                    tcp.NoDelay = true;
                    tcp.ReceiveTimeout = 0;
                    ThreadPool.QueueUserWorkItem(delegate { HandleClient(tcp); });
                }
                catch (SocketException)
                {
                    break;
                }
                catch (Exception ex)
                {
                    Console.WriteLine("[警告] 接受連線失敗: " + ex.Message);
                }
            }
            return 0;
        }

        private static TcpListener StartListener(int startPort)
        {
            for (int p = startPort; p <= startPort + 10; p++)
            {
                try
                {
                    TcpListener l = new TcpListener(IPAddress.Any, p);
                    l.Start();
                    _port = p;
                    return l;
                }
                catch (SocketException)
                {
                    continue;
                }
            }
            return null;
        }

        private static List<IpEntry> GetLocalIps()
        {
            List<IpEntry> results = new List<IpEntry>();
            try
            {
                NetworkInterface[] nics = NetworkInterface.GetAllNetworkInterfaces();
                foreach (NetworkInterface nic in nics)
                {
                    if (nic.OperationalStatus != OperationalStatus.Up) continue;
                    if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                        nic.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;

                    string desc = (nic.Name + " " + nic.Description).ToLowerInvariant();
                    int priority = 50;
                    if (desc.Contains("virtual") || desc.Contains("vmware") || desc.Contains("vbox") ||
                        desc.Contains("hyper-v") || desc.Contains("wsl") || desc.Contains("vethernet") ||
                        desc.Contains("docker") || desc.Contains("loopback") || desc.Contains("tailscale") ||
                        desc.Contains("zerotier") || desc.Contains("vpn"))
                    {
                        priority = 10;
                    }
                    else if (nic.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 || desc.Contains("wi-fi") || desc.Contains("wireless"))
                    {
                        priority = 100;
                    }
                    else if (nic.NetworkInterfaceType == NetworkInterfaceType.Ethernet)
                    {
                        priority = 80;
                    }

                    IPInterfaceProperties props = nic.GetIPProperties();
                    foreach (UnicastIPAddressInformation addr in props.UnicastAddresses)
                    {
                        if (addr.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                        string ip = addr.Address.ToString();
                        if (ip.StartsWith("127.") || ip.StartsWith("169.254.")) continue;

                        results.Add(new IpEntry { Ip = ip, Name = nic.Name, Priority = priority });
                    }
                }
            }
            catch { }

            results.Sort(delegate(IpEntry a, IpEntry b)
            {
                int cmp = b.Priority.CompareTo(a.Priority);
                if (cmp != 0) return cmp;
                return string.Compare(a.Ip, b.Ip, StringComparison.Ordinal);
            });
            return results;
        }

        private static void HandleClient(TcpClient tcp)
        {
            NetworkStream stream = null;
            try
            {
                tcp.ReceiveTimeout = 5000;
                stream = tcp.GetStream();
                string headerText = ReadHttpHeaders(stream);
                if (string.IsNullOrEmpty(headerText))
                {
                    tcp.Close();
                    return;
                }

                string[] lines = headerText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                if (lines.Length == 0)
                {
                    tcp.Close();
                    return;
                }

                string[] reqParts = lines[0].Split(' ');
                if (reqParts.Length < 2)
                {
                    SendHttpResponse(stream, "400 Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request"));
                    tcp.Close();
                    return;
                }

                string method = reqParts[0].ToUpperInvariant();
                string rawTarget = reqParts[1];
                Dictionary<string, string> headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 1; i < lines.Length; i++)
                {
                    int colon = lines[i].IndexOf(':');
                    if (colon > 0)
                    {
                        string k = lines[i].Substring(0, colon).Trim();
                        string v = lines[i].Substring(colon + 1).Trim();
                        headers[k] = v;
                    }
                }

                string pathOnly = rawTarget;
                string query = "";
                int qIdx = rawTarget.IndexOf('?');
                if (qIdx >= 0)
                {
                    pathOnly = rawTarget.Substring(0, qIdx);
                    query = rawTarget.Substring(qIdx + 1);
                }

                // Check WebSocket upgrade
                string upgradeVal;
                string wsKey;
                if (pathOnly == "/ws" &&
                    headers.TryGetValue("Upgrade", out upgradeVal) &&
                    upgradeVal.Equals("websocket", StringComparison.OrdinalIgnoreCase) &&
                    headers.TryGetValue("Sec-WebSocket-Key", out wsKey))
                {
                    tcp.ReceiveTimeout = 0;
                    HandleWebSocket(tcp, stream, wsKey, query);
                    return;
                }

                if (method != "GET" && method != "HEAD")
                {
                    SendHttpResponse(stream, "405 Method Not Allowed", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Method Not Allowed"));
                    tcp.Close();
                    return;
                }

                if (pathOnly == "/api/info")
                {
                    string json = BuildInfoJson();
                    SendHttpResponse(stream, "200 OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json), method == "HEAD");
                    tcp.Close();
                    return;
                }

                ServeStaticFile(stream, pathOnly, method == "HEAD");
            }
            catch
            {
                // Ignore abruptly closed client sockets
            }
            finally
            {
                try { if (tcp != null) tcp.Close(); } catch { }
            }
        }

        private static string ReadHttpHeaders(NetworkStream stream)
        {
            List<byte> buf = new List<byte>(1024);
            byte[] single = new byte[1];
            int state = 0;
            while (buf.Count < 16384)
            {
                int read = stream.Read(single, 0, 1);
                if (read <= 0) return null;
                byte b = single[0];
                buf.Add(b);

                if (state == 0 && b == '\r') state = 1;
                else if (state == 1 && b == '\n') state = 2;
                else if (state == 2 && b == '\r') state = 3;
                else if (state == 3 && b == '\n') break;
                else state = (b == '\r') ? 1 : 0;
            }
            return Encoding.ASCII.GetString(buf.ToArray());
        }

        private static string BuildInfoJson()
        {
            List<IpEntry> ips = GetLocalIps();
            int phones = 0;
            int games = 0;
            lock (_clientsLock)
            {
                foreach (WsClient c in _clients)
                {
                    if (c.Role == "controller") phones++;
                    else if (c.Role == "game") games++;
                }
            }

            StringBuilder sb = new StringBuilder();
            sb.Append("{\"port\":").Append(_port);
            sb.Append(",\"pcUrl\":\"").Append(JsonEscape("http://localhost:" + _port + "/")).Append("\"");
            sb.Append(",\"connectedPhones\":").Append(phones);
            sb.Append(",\"connectedGames\":").Append(games);
            sb.Append(",\"urls\":[");
            for (int i = 0; i < ips.Count; i++)
            {
                if (i > 0) sb.Append(",");
                string url = "http://" + ips[i].Ip + ":" + _port + "/controller.html";
                sb.Append("{\"ip\":\"").Append(JsonEscape(ips[i].Ip)).Append("\"");
                sb.Append(",\"name\":\"").Append(JsonEscape(ips[i].Name)).Append("\"");
                sb.Append(",\"url\":\"").Append(JsonEscape(url)).Append("\"}");
            }
            sb.Append("]}");
            return sb.ToString();
        }

        private static void ServeStaticFile(NetworkStream stream, string pathOnly, bool headOnly)
        {
            string decoded;
            try
            {
                decoded = Uri.UnescapeDataString(pathOnly);
            }
            catch
            {
                SendHttpResponse(stream, "400 Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Invalid URL"));
                return;
            }

            if (decoded == "/" || string.IsNullOrEmpty(decoded)) decoded = "/index.html";
            if (decoded == "/controller") decoded = "/controller.html";

            string relative = decoded.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
            string fullPath;
            try
            {
                fullPath = Path.GetFullPath(Path.Combine(_rootDir, relative));
            }
            catch
            {
                SendHttpResponse(stream, "400 Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Path"));
                return;
            }

            if (!fullPath.StartsWith(_rootDir, StringComparison.OrdinalIgnoreCase))
            {
                SendHttpResponse(stream, "403 Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"));
                return;
            }

            // Do not expose server source or executables over HTTP
            string relNorm = fullPath.Substring(_rootDir.Length).Replace('\\', '/');
            if (relNorm.StartsWith("server/", StringComparison.OrdinalIgnoreCase) ||
                relNorm.EndsWith(".bat", StringComparison.OrdinalIgnoreCase) ||
                relNorm.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
                relNorm.EndsWith(".cs", StringComparison.OrdinalIgnoreCase))
            {
                SendHttpResponse(stream, "403 Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"));
                return;
            }

            if (!File.Exists(fullPath))
            {
                SendHttpResponse(stream, "404 Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found: " + decoded));
                return;
            }

            string ext = Path.GetExtension(fullPath);
            string contentType;
            if (!MimeTypes.TryGetValue(ext, out contentType))
            {
                contentType = "application/octet-stream";
            }

            byte[] body = File.ReadAllBytes(fullPath);
            SendHttpResponse(stream, "200 OK", contentType, body, headOnly);
        }

        private static void SendHttpResponse(NetworkStream stream, string status, string contentType, byte[] body, bool headOnly = false)
        {
            StringBuilder sb = new StringBuilder();
            sb.Append("HTTP/1.1 ").Append(status).Append("\r\n");
            sb.Append("Content-Type: ").Append(contentType).Append("\r\n");
            sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
            sb.Append("Cache-Control: no-store\r\n");
            sb.Append("Connection: close\r\n\r\n");
            byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (!headOnly && body.Length > 0)
            {
                stream.Write(body, 0, body.Length);
            }
            stream.Flush();
        }

        private static string GetQueryParam(string query, string key)
        {
            if (string.IsNullOrEmpty(query)) return null;
            string[] pairs = query.Split('&');
            foreach (string pair in pairs)
            {
                int eq = pair.IndexOf('=');
                if (eq > 0 && pair.Substring(0, eq) == key)
                {
                    return Uri.UnescapeDataString(pair.Substring(eq + 1));
                }
            }
            return null;
        }

        private static void HandleWebSocket(TcpClient tcp, NetworkStream stream, string wsKey, string query)
        {
            string accept;
            using (SHA1 sha1 = SHA1.Create())
            {
                byte[] hash = sha1.ComputeHash(Encoding.ASCII.GetBytes(wsKey + WsMagic));
                accept = Convert.ToBase64String(hash);
            }

            string handshake =
                "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
            byte[] hsBytes = Encoding.ASCII.GetBytes(handshake);
            stream.Write(hsBytes, 0, hsBytes.Length);
            stream.Flush();

            WsClient client = new WsClient { Tcp = tcp, Stream = stream };
            string role = GetQueryParam(query, "role");
            if (role == "game" || role == "controller") client.Role = role;

            lock (_clientsLock)
            {
                _clients.Add(client);
            }

            Console.WriteLine("[WS] 新連線加入，角色：" + client.Role + " (" + tcp.Client.RemoteEndPoint + ")");
            BroadcastClientsCount();

            if (client.Role == "controller" && _lastGameStateJson != null)
            {
                SendWsText(client, _lastGameStateJson);
            }

            try
            {
                MemoryStream msgBuffer = null;
                while (!client.Closed)
                {
                    int b0 = stream.ReadByte();
                    if (b0 < 0) break;
                    int b1 = stream.ReadByte();
                    if (b1 < 0) break;

                    bool fin = (b0 & 0x80) != 0;
                    int opcode = b0 & 0x0F;
                    bool masked = (b1 & 0x80) != 0;
                    long payloadLen = b1 & 0x7F;

                    if (payloadLen == 126)
                    {
                        byte[] ext = ReadExact(stream, 2);
                        if (ext == null) break;
                        payloadLen = (ext[0] << 8) | ext[1];
                    }
                    else if (payloadLen == 127)
                    {
                        byte[] ext = ReadExact(stream, 8);
                        if (ext == null) break;
                        payloadLen = 0;
                        for (int i = 0; i < 8; i++)
                        {
                            payloadLen = (payloadLen << 8) | ext[i];
                        }
                    }

                    if (payloadLen < 0 || payloadLen > 65536) break;

                    byte[] maskKey = null;
                    if (masked)
                    {
                        maskKey = ReadExact(stream, 4);
                        if (maskKey == null) break;
                    }

                    byte[] payload = payloadLen > 0 ? ReadExact(stream, (int)payloadLen) : new byte[0];
                    if (payload == null) break;

                    if (masked)
                    {
                        for (int i = 0; i < payload.Length; i++)
                        {
                            payload[i] = (byte)(payload[i] ^ maskKey[i & 3]);
                        }
                    }

                    if (opcode == 0x8) // Close
                    {
                        SendWsControl(client, 0x8, new byte[0]);
                        break;
                    }
                    if (opcode == 0x9) // Ping
                    {
                        SendWsControl(client, 0xA, payload);
                        continue;
                    }
                    if (opcode == 0xA) // Pong
                    {
                        continue;
                    }

                    if (opcode == 0x1 || opcode == 0x0)
                    {
                        if (opcode == 0x1)
                        {
                            msgBuffer = new MemoryStream();
                        }
                        if (msgBuffer == null) continue;
                        msgBuffer.Write(payload, 0, payload.Length);
                        if (msgBuffer.Length > 65536) break;

                        if (fin)
                        {
                            string text = Encoding.UTF8.GetString(msgBuffer.ToArray());
                            msgBuffer = null;
                            HandleWsMessage(client, text);
                        }
                    }
                }
            }
            catch
            {
                // Client disconnected
            }
            finally
            {
                client.Closed = true;
                bool wasController = client.Role == "controller";
                lock (_clientsLock)
                {
                    _clients.Remove(client);
                }
                Console.WriteLine("[WS] 連線中斷，角色：" + client.Role);

                if (wasController)
                {
                    // Ensure game never keeps a lane stuck after phone disconnects
                    int remainingPhones = CountRole("controller");
                    if (remainingPhones == 0)
                    {
                        BroadcastToRole("game", "{\"type\":\"releaseAll\"}");
                    }
                }
                BroadcastClientsCount();
            }
        }

        private static int CountRole(string role)
        {
            int count = 0;
            lock (_clientsLock)
            {
                foreach (WsClient c in _clients)
                {
                    if (c.Role == role) count++;
                }
            }
            return count;
        }

        private static void HandleWsMessage(WsClient sender, string text)
        {
            string msgType = ExtractJsonString(text, "type");
            if (msgType == "hello")
            {
                string role = ExtractJsonString(text, "role");
                if (role == "game" || role == "controller")
                {
                    sender.Role = role;
                    BroadcastClientsCount();
                    if (role == "controller" && _lastGameStateJson != null)
                    {
                        SendWsText(sender, _lastGameStateJson);
                    }
                }
                return;
            }

            if (msgType == "ping")
            {
                Match m = Regex.Match(text, "\"t\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)");
                string tVal = m.Success ? m.Groups[1].Value : "0";
                SendWsText(sender, "{\"type\":\"pong\",\"t\":" + tVal + "}");
                return;
            }

            if (sender.Role == "controller")
            {
                BroadcastToRole("game", text);
                return;
            }

            if (sender.Role == "game")
            {
                if (msgType == "state")
                {
                    _lastGameStateJson = text;
                }
                BroadcastToRole("controller", text);
            }
        }

        private static void BroadcastClientsCount()
        {
            int phones = 0;
            int games = 0;
            List<WsClient> snapshot;
            lock (_clientsLock)
            {
                snapshot = new List<WsClient>(_clients);
                foreach (WsClient c in _clients)
                {
                    if (c.Role == "controller") phones++;
                    else if (c.Role == "game") games++;
                }
            }
            string json = "{\"type\":\"clients\",\"phones\":" + phones + ",\"games\":" + games + "}";
            foreach (WsClient c in snapshot)
            {
                SendWsText(c, json);
            }
        }

        private static void BroadcastToRole(string role, string json)
        {
            List<WsClient> targets = new List<WsClient>();
            lock (_clientsLock)
            {
                foreach (WsClient c in _clients)
                {
                    if (c.Role == role && !c.Closed) targets.Add(c);
                }
            }
            foreach (WsClient c in targets)
            {
                SendWsText(c, json);
            }
        }

        private static void SendWsText(WsClient client, string text)
        {
            byte[] payload = Encoding.UTF8.GetBytes(text);
            SendWsFrame(client, 0x1, payload);
        }

        private static void SendWsControl(WsClient client, byte opcode, byte[] payload)
        {
            SendWsFrame(client, opcode, payload);
        }

        private static void SendWsFrame(WsClient client, byte opcode, byte[] payload)
        {
            if (client.Closed) return;
            try
            {
                int headerLen = payload.Length <= 125 ? 2 : (payload.Length <= 65535 ? 4 : 10);
                byte[] frame = new byte[headerLen + payload.Length];
                frame[0] = (byte)(0x80 | opcode);

                if (payload.Length <= 125)
                {
                    frame[1] = (byte)payload.Length;
                }
                else if (payload.Length <= 65535)
                {
                    frame[1] = 126;
                    frame[2] = (byte)((payload.Length >> 8) & 0xFF);
                    frame[3] = (byte)(payload.Length & 0xFF);
                }
                else
                {
                    frame[1] = 127;
                    long len = payload.Length;
                    for (int i = 0; i < 8; i++)
                    {
                        frame[9 - i] = (byte)((len >> (8 * i)) & 0xFF);
                    }
                }

                if (payload.Length > 0)
                {
                    Buffer.BlockCopy(payload, 0, frame, headerLen, payload.Length);
                }

                lock (client.WriteLock)
                {
                    if (!client.Closed)
                    {
                        client.Stream.Write(frame, 0, frame.Length);
                        client.Stream.Flush();
                    }
                }
            }
            catch
            {
                client.Closed = true;
            }
        }

        private static byte[] ReadExact(NetworkStream stream, int count)
        {
            byte[] buf = new byte[count];
            int offset = 0;
            while (offset < count)
            {
                int read = stream.Read(buf, offset, count - offset);
                if (read <= 0) return null;
                offset += read;
            }
            return buf;
        }

        private static string ExtractJsonString(string json, string key)
        {
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"])*)\"");
            return m.Success ? m.Groups[1].Value : null;
        }

        private static string JsonEscape(string s)
        {
            if (s == null) return "";
            StringBuilder sb = new StringBuilder(s.Length);
            foreach (char c in s)
            {
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\t': sb.Append("\\t"); break;
                    default: sb.Append(c); break;
                }
            }
            return sb.ToString();
        }
    }
}
