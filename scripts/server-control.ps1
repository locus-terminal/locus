Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

[System.Windows.Forms.Application]::EnableVisualStyles()

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$targetUrl = "http://localhost:5173"
$ports = @(3001, 5173)
# [MT5-LIFECYCLE] Durdururken MT5 köprüsü (8765) ve onun açtığı MT5 de kapansın.
$stopPorts = @(3001, 5173, 8765)

# Renk Paleti (TradingView Koyu Tema)
$bgColor = [System.Drawing.Color]::FromArgb(19, 23, 34)       # #131722
$panelColor = [System.Drawing.Color]::FromArgb(30, 34, 45)    # #1e222d
$borderColor = [System.Drawing.Color]::FromArgb(42, 46, 57)   # #2a2e39
$textColor = [System.Drawing.Color]::FromArgb(209, 212, 220)  # #d1d4dc
$mutedColor = [System.Drawing.Color]::FromArgb(120, 123, 134) # #787b86
$greenColor = [System.Drawing.Color]::FromArgb(38, 166, 154)  # #26a69a
$redColor = [System.Drawing.Color]::FromArgb(239, 83, 80)     # #ef5350
$blueColor = [System.Drawing.Color]::FromArgb(41, 98, 255)    # #2962ff
$btnSecColor = [System.Drawing.Color]::FromArgb(42, 46, 57)   # #2a2e39

# Form
$form = New-Object System.Windows.Forms.Form
$form.Text = "Locus Sunucu Kontrol"
$form.Size = New-Object System.Drawing.Size(360, 335)
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedSingle
$form.MaximizeBox = $false
$form.BackColor = $bgColor
$form.ForeColor = $textColor
$form.Font = New-Object System.Drawing.Font("Segoe UI", 9.5)

# Başlık
$titleLabel = New-Object System.Windows.Forms.Label
$titleLabel.Text = "Locus Yerel Sunucu"
$titleLabel.Location = New-Object System.Drawing.Point(20, 16)
$titleLabel.Size = New-Object System.Drawing.Size(304, 24)
$titleLabel.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 11.5)
$titleLabel.ForeColor = $textColor
$form.Controls.Add($titleLabel)

# Durum Paneli
$statusPanel = New-Object System.Windows.Forms.Panel
$statusPanel.Location = New-Object System.Drawing.Point(20, 48)
$statusPanel.Size = New-Object System.Drawing.Size(304, 62)
$statusPanel.BackColor = $panelColor
$statusPanel.BorderStyle = [System.Windows.Forms.BorderStyle]::FixedSingle
$form.Controls.Add($statusPanel)

$statusDot = New-Object System.Windows.Forms.Label
$statusDot.Text = [char]0x25CF
$statusDot.Location = New-Object System.Drawing.Point(12, 10)
$statusDot.Size = New-Object System.Drawing.Size(18, 22)
$statusDot.Font = New-Object System.Drawing.Font("Segoe UI", 12)
$statusDot.ForeColor = $redColor
$statusPanel.Controls.Add($statusDot)

$statusLabel = New-Object System.Windows.Forms.Label
$statusLabel.Text = "Durum: KONTROL EDİLİYOR..."
$statusLabel.Location = New-Object System.Drawing.Point(32, 11)
$statusLabel.Size = New-Object System.Drawing.Size(260, 22)
$statusLabel.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 10)
$statusLabel.ForeColor = $textColor
$statusPanel.Controls.Add($statusLabel)

$portsLabel = New-Object System.Windows.Forms.Label
$portsLabel.Text = "Port 3001: -   |   Port 5173: -"
$portsLabel.Location = New-Object System.Drawing.Point(14, 36)
$portsLabel.Size = New-Object System.Drawing.Size(276, 18)
$portsLabel.Font = New-Object System.Drawing.Font("Segoe UI", 8.5)
$portsLabel.ForeColor = $mutedColor
$statusPanel.Controls.Add($portsLabel)

# Ana Buton (Başlat / Durdur)
$toggleButton = New-Object System.Windows.Forms.Button
$toggleButton.Text = "Sunucuyu Başlat"
$toggleButton.Location = New-Object System.Drawing.Point(20, 124)
$toggleButton.Size = New-Object System.Drawing.Size(304, 38)
$toggleButton.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$toggleButton.FlatAppearance.BorderSize = 0
$toggleButton.BackColor = $blueColor
$toggleButton.ForeColor = [System.Drawing.Color]::White
$toggleButton.Font = New-Object System.Drawing.Font("Segoe UI Semibold", 10)
$toggleButton.Cursor = [System.Windows.Forms.Cursors]::Hand
$form.Controls.Add($toggleButton)

# İkinci Küçük Buton (Tarayıcıda Aç)
$browserButton = New-Object System.Windows.Forms.Button
$browserButton.Text = "Tarayıcıda Aç (localhost:5173)"
$browserButton.Location = New-Object System.Drawing.Point(20, 170)
$browserButton.Size = New-Object System.Drawing.Size(304, 30)
$browserButton.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$browserButton.FlatAppearance.BorderColor = $borderColor
$browserButton.FlatAppearance.BorderSize = 1
$browserButton.BackColor = $btnSecColor
$browserButton.ForeColor = $textColor
$browserButton.Font = New-Object System.Drawing.Font("Segoe UI", 9)
$browserButton.Cursor = [System.Windows.Forms.Cursors]::Hand
$form.Controls.Add($browserButton)

# [MOBILE-ACCESS | kullanıcı isteği 2026-11-27] Telefondan açmak için adresler (Wi-Fi ve Tailscale)
# [SEC-LAN | kullanıcı isteği 2026-11-28] Telefon erişimi varsayılan KAPALI; açıkken site aynı ağdaki herkese açılır.
$lanCheck = New-Object System.Windows.Forms.CheckBox
$lanCheck.Text = "Telefon erişimi (aynı Wi-Fi) - yalnız güvendiğin ağda"
$lanCheck.Location = New-Object System.Drawing.Point(20, 206)
$lanCheck.Size = New-Object System.Drawing.Size(320, 22)
$lanCheck.Font = New-Object System.Drawing.Font("Segoe UI", 8.5)
$lanCheck.ForeColor = $textColor
$lanCheck.Checked = $false
$form.Controls.Add($lanCheck)

$phoneLabel = New-Object System.Windows.Forms.Label
$phoneLabel.Text = "Telefon: -"
$phoneLabel.Location = New-Object System.Drawing.Point(20, 232)
$phoneLabel.Size = New-Object System.Drawing.Size(304, 48)
$phoneLabel.Font = New-Object System.Drawing.Font("Segoe UI", 8.5)
$phoneLabel.ForeColor = $mutedColor
$form.Controls.Add($phoneLabel)

function Test-LanListening {
    # 5173 yalnız 127.0.0.1'de değil de 0.0.0.0 / :: / LAN IP'de dinleniyorsa telefon erişimi açıktır.
    $c = @(Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -ne '127.0.0.1' -and $_.LocalAddress -ne '::1' })
    return $c.Count -gt 0
}

function Get-PhoneUrlText {
    if (-not (Test-LanListening)) {
        if ($lanCheck.Checked) { return "Telefon erişimi seçili: sunucuyu durdurup yeniden başlat." }
        return "Telefon erişimi kapalı (site yalnız bu bilgisayarda açılır)."
    }
    $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' })
    $ts = $ips | Where-Object { $_.InterfaceAlias -like '*Tailscale*' } | Select-Object -First 1
    $lan = $ips | Where-Object {
        $_.InterfaceAlias -notlike '*Tailscale*' -and $_.InterfaceAlias -notlike '*vEthernet*' -and
        ($_.IPAddress -like '192.168.*' -or $_.IPAddress -like '10.*' -or $_.IPAddress -match '^172\.(1[6-9]|2\d|3[01])\.')
    } | Select-Object -First 1
    $lanText = if ($lan) { "http://$($lan.IPAddress):5173" } else { "bulunamadı" }
    $tsText = if ($ts) { "http://$($ts.IPAddress):5173" } else { "Tailscale kurulu değil" }
    return "Telefon (ev Wi-Fi): $lanText`nTelefon (Tailscale): $tsText"
}

function Get-ListeningConnections {
    return @(Get-NetTCPConnection -LocalPort $ports -State Listen -ErrorAction SilentlyContinue)
}

function Start-DevServer {
    # [SEC-LAN] Kutu işaretliyse Vite tüm ağ arayüzlerine açılır (vite.config.ts → TV_LAN).
    if ($lanCheck.Checked) { $env:TV_LAN = '1' } else { Remove-Item Env:TV_LAN -ErrorAction SilentlyContinue }
    Start-Process -FilePath "npm.cmd" -ArgumentList "run", "dev" -WorkingDirectory $projectRoot -WindowStyle Minimized
}

function Stop-DevServer {
    $connections = @(Get-NetTCPConnection -LocalPort $stopPorts -State Listen -ErrorAction SilentlyContinue)
    $pids = @($connections | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
    foreach ($procId in $pids) {
        & taskkill /PID $procId /T /F 2>$null | Out-Null
    }
}

function Update-ServerStatus {
    $connections = Get-ListeningConnections
    $port3001 = $null -ne ($connections | Where-Object { $_.LocalPort -eq 3001 } | Select-Object -First 1)
    $port5173 = $null -ne ($connections | Where-Object { $_.LocalPort -eq 5173 } | Select-Object -First 1)
    $isRunning = $port3001 -or $port5173

    $p3001Text = if ($port3001) { "Açık" } else { "Kapalı" }
    $p5173Text = if ($port5173) { "Açık" } else { "Kapalı" }
    $portsLabel.Text = "Port 3001: $p3001Text   |   Port 5173: $p5173Text"
    $phoneLabel.Text = Get-PhoneUrlText

    if ($isRunning) {
        $statusDot.ForeColor = $greenColor
        $statusLabel.Text = "Durum: ÇALIŞIYOR"
        $statusLabel.ForeColor = $greenColor
        $toggleButton.Text = "Sunucuyu Durdur"
        $toggleButton.BackColor = $redColor
    } else {
        $statusDot.ForeColor = $redColor
        $statusLabel.Text = "Durum: KAPALI"
        $statusLabel.ForeColor = $textColor
        $toggleButton.Text = "Sunucuyu Başlat"
        $toggleButton.BackColor = $blueColor
    }
}

$toggleButton.Add_Click({
    $toggleButton.Enabled = $false
    try {
        $connections = Get-ListeningConnections
        if ($connections.Count -gt 0) {
            Stop-DevServer
            Start-Sleep -Milliseconds 400
        } else {
            Start-DevServer
            Start-Sleep -Milliseconds 500
        }
        Update-ServerStatus
    } finally {
        $toggleButton.Enabled = $true
    }
})

$browserButton.Add_Click({
    $connections = Get-ListeningConnections
    $port5173 = $null -ne ($connections | Where-Object { $_.LocalPort -eq 5173 } | Select-Object -First 1)
    if (-not $port5173) {
        $result = [System.Windows.Forms.MessageBox]::Show(
            "Sunucu şu anda kapalı (Port 5173 dinlenmiyor).`nÖnce sunucuyu başlatmak ister misiniz?",
            "Locus Sunucu Kontrol",
            [System.Windows.Forms.MessageBoxButtons]::YesNo,
            [System.Windows.Forms.MessageBoxIcon]::Warning
        )
        if ($result -eq [System.Windows.Forms.DialogResult]::Yes) {
            Start-DevServer
            Update-ServerStatus
            Start-Process $targetUrl
        }
        return
    }
    Start-Process $targetUrl
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.Add_Tick({
    Update-ServerStatus
})

$form.Add_Shown({
    Update-ServerStatus
    $timer.Start()
})

$form.Add_FormClosing({
    $timer.Stop()
    $timer.Dispose()
})

[void]$form.ShowDialog()
