Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

# Win32 helpers: 100% click-through / no-activate overlay + global F8 hotkey to toggle Mini-HUD
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class NuzlockeOverlayWin32 {
    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TRANSPARENT = 0x00000020;
    public const int WS_EX_TOOLWINDOW = 0x00000080;
    public const int WS_EX_NOACTIVATE = 0x08000000;

    public const int WM_HOTKEY = 0x0312;
    public const uint VK_F8 = 0x77;

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
}
"@

# ==========================================================
# 1. TOP-CENTER ALERT BANNER WINDOW
# ==========================================================
[xml]$alertXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="LoL Nuzlocke Alert"
        Width="560"
        Height="152"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        ShowActivated="False"
        Focusable="False"
        IsHitTestVisible="False"
        ResizeMode="NoResize">
  <Grid Margin="16,10,16,16">
    <Border x:Name="CardBorder"
            CornerRadius="14"
            Background="#EE081426"
            BorderBrush="#FF0AC8B9"
            BorderThickness="2.5"
            Padding="14,12"
            Opacity="0">
      <Border.Effect>
        <DropShadowEffect x:Name="CardGlow" Color="#0AC8B9" BlurRadius="26" ShadowDepth="0" Opacity="0.85" />
      </Border.Effect>
      <Border.RenderTransform>
        <TranslateTransform x:Name="CardSlide" Y="-36" />
      </Border.RenderTransform>
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="Auto" />
          <ColumnDefinition Width="*" />
        </Grid.ColumnDefinitions>

        <Border x:Name="IconFrame"
                Grid.Column="0"
                Width="68"
                Height="68"
                CornerRadius="12"
                BorderBrush="#FFC8AA6E"
                BorderThickness="2"
                Background="#FF050A14"
                Margin="0,0,14,0"
                VerticalAlignment="Center">
          <Image x:Name="ChampIcon" Stretch="UniformToFill" />
        </Border>

        <StackPanel Grid.Column="1" VerticalAlignment="Center">
          <Border x:Name="TagPill"
                  HorizontalAlignment="Left"
                  CornerRadius="999"
                  Background="#FF0AC8B9"
                  Padding="10,2"
                  Margin="0,0,0,4">
            <TextBlock x:Name="TagText"
                       Text="CHAMPION CAPTURE !"
                       Foreground="#FF04131C"
                       FontFamily="Segoe UI"
                       FontWeight="ExtraBold"
                       FontSize="11" />
          </Border>

          <TextBlock x:Name="TitleText"
                     Text="AHRI"
                     Foreground="#FFF0E6D2"
                     FontFamily="Segoe UI"
                     FontWeight="Bold"
                     FontSize="22"
                     TextTrimming="CharacterEllipsis" />

          <TextBlock x:Name="SubText"
                     Text="Tirage #1 : 2.40%"
                     Foreground="#FFCBD5E1"
                     FontFamily="Segoe UI"
                     FontWeight="SemiBold"
                     FontSize="12.5"
                     Margin="0,2,0,0"
                     TextTrimming="CharacterEllipsis" />
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</Window>
"@

# ==========================================================
# 2. TOP-LEFT DISCREET MINI-HUD WINDOW (In-Game Only, F8 toggle)
# ==========================================================
[xml]$hudXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="LoL Nuzlocke Mini-HUD"
        Width="270"
        SizeToContent="Height"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        ShowActivated="False"
        Focusable="False"
        IsHitTestVisible="False"
        ResizeMode="NoResize">
  <Border x:Name="HudBorder"
          Margin="8"
          CornerRadius="12"
          Background="#D8071223"
          BorderBrush="#AAc8aa6e"
          BorderThickness="1.5"
          Padding="11,9"
          Visibility="Collapsed">
    <Border.Effect>
      <DropShadowEffect Color="#000000" BlurRadius="16" ShadowDepth="2" Opacity="0.7" />
    </Border.Effect>
    <StackPanel>
      <Grid Margin="0,0,0,6">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*" />
          <ColumnDefinition Width="Auto" />
        </Grid.ColumnDefinitions>
        <TextBlock Text="LoL NUZLOCKE"
                   Foreground="#FFC8AA6E"
                   FontFamily="Segoe UI"
                   FontWeight="ExtraBold"
                   FontSize="11" />
        <TextBlock Grid.Column="1"
                   Text="[F8]"
                   Foreground="#FF64748B"
                   FontFamily="Segoe UI"
                   FontWeight="SemiBold"
                   FontSize="10" />
      </Grid>

      <Grid Margin="0,0,0,6">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*" />
          <ColumnDefinition Width="*" />
        </Grid.ColumnDefinitions>
        <Border Grid.Column="0" Background="#440AC8B9" CornerRadius="6" Padding="7,4" Margin="0,0,4,0">
          <TextBlock x:Name="HudAliveText"
                     Text="Vivants : 1"
                     Foreground="#FF7EF9EF"
                     FontFamily="Segoe UI"
                     FontWeight="Bold"
                     FontSize="11.5" />
        </Border>
        <Border Grid.Column="1" Background="#44A855F7" CornerRadius="6" Padding="7,4" Margin="4,0,0,0">
          <TextBlock x:Name="HudWinsText"
                     Text="Palier : 0/5"
                     Foreground="#FFE9D5FF"
                     FontFamily="Segoe UI"
                     FontWeight="Bold"
                     FontSize="11.5" />
        </Border>
      </Grid>

      <Border x:Name="HudLastLifeBanner"
              Background="#CC991B1B"
              BorderBrush="#FFE84057"
              BorderThickness="1"
              CornerRadius="6"
              Padding="7,3"
              Margin="0,0,0,6"
              Visibility="Collapsed">
        <TextBlock Text="⚠️ DERNIÈRE VIE ! NE MEURS PAS !"
                   Foreground="#FFFFE4E8"
                   FontFamily="Segoe UI"
                   FontWeight="ExtraBold"
                   FontSize="10.5"
                   HorizontalAlignment="Center" />
      </Border>

      <StackPanel x:Name="HudKillsPanel" />
    </StackPanel>
  </Border>
</Window>
"@

$alertWindow = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $alertXaml))
$hudWindow   = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $hudXaml))

$cardBorder = $alertWindow.FindName("CardBorder")
$cardGlow   = $alertWindow.FindName("CardGlow")
$cardSlide  = $alertWindow.FindName("CardSlide")
$iconFrame  = $alertWindow.FindName("IconFrame")
$champIcon  = $alertWindow.FindName("ChampIcon")
$tagPill    = $alertWindow.FindName("TagPill")
$tagText    = $alertWindow.FindName("TagText")
$titleText  = $alertWindow.FindName("TitleText")
$subText    = $alertWindow.FindName("SubText")

$hudBorder         = $hudWindow.FindName("HudBorder")
$hudAliveText      = $hudWindow.FindName("HudAliveText")
$hudWinsText       = $hudWindow.FindName("HudWinsText")
$hudLastLifeBanner = $hudWindow.FindName("HudLastLifeBanner")
$hudKillsPanel     = $hudWindow.FindName("HudKillsPanel")

# Positioning
$screenWidth = [System.Windows.SystemParameters]::PrimaryScreenWidth
$alertWindow.Left = [Math]::Floor(($screenWidth - $alertWindow.Width) / 2)
$alertWindow.Top  = 24
$hudWindow.Left   = 16
$hudWindow.Top    = 16

$script:hudUserHidden = $false
$script:hudServerVisible = $false
$script:hotkeyId = 9001
$script:alertHwnd = [IntPtr]::Zero

function Set-ClickThrough($win) {
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($win)
    $hwnd = $helper.Handle
    $exStyle = [NuzlockeOverlayWin32]::GetWindowLong($hwnd, [NuzlockeOverlayWin32]::GWL_EXSTYLE)
    $newStyle = $exStyle -bor [NuzlockeOverlayWin32]::WS_EX_TRANSPARENT -bor [NuzlockeOverlayWin32]::WS_EX_TOOLWINDOW -bor [NuzlockeOverlayWin32]::WS_EX_NOACTIVATE
    [void][NuzlockeOverlayWin32]::SetWindowLong($hwnd, [NuzlockeOverlayWin32]::GWL_EXSTYLE, $newStyle)
    return $hwnd
}

function Refresh-HudVisibility {
    if ($script:hudServerVisible -and -not $script:hudUserHidden) {
        $hudBorder.Visibility = [System.Windows.Visibility]::Visible
        $hudWindow.Topmost = $false
        $hudWindow.Topmost = $true
    } else {
        $hudBorder.Visibility = [System.Windows.Visibility]::Collapsed
    }
}

$alertWindow.Add_SourceInitialized({
    $hwnd = Set-ClickThrough $alertWindow
    $script:alertHwnd = $hwnd

    # Register global F8 hotkey to toggle Mini-HUD in-game
    [void][NuzlockeOverlayWin32]::RegisterHotKey($hwnd, $script:hotkeyId, 0, [NuzlockeOverlayWin32]::VK_F8)
    $source = [System.Windows.Interop.HwndSource]::FromHwnd($hwnd)
    $hook = [System.Windows.Interop.HwndSourceHook]{
        param([IntPtr]$h, [int]$msg, [IntPtr]$wParam, [IntPtr]$lParam, [ref]$handled)
        if ($msg -eq [NuzlockeOverlayWin32]::WM_HOTKEY -and $wParam.ToInt32() -eq $script:hotkeyId) {
            $script:hudUserHidden = -not $script:hudUserHidden
            Refresh-HudVisibility
            $handled.Value = $true
        }
        return [IntPtr]::Zero
    }
    $source.AddHook($hook)
})

$hudWindow.Add_SourceInitialized({
    [void](Set-ClickThrough $hudWindow)
})

$brushConverter = New-Object System.Windows.Media.BrushConverter
$colorConverter = New-Object System.Windows.Media.ColorConverter

$hideTimer = New-Object System.Windows.Threading.DispatcherTimer
$hideTimer.Add_Tick({
    $hideTimer.Stop()
    $fadeOut = New-Object System.Windows.Media.Animation.DoubleAnimation(0.0, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(420)))
    $slideUp = New-Object System.Windows.Media.Animation.DoubleAnimation(-28.0, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(420)))
    $cardBorder.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $fadeOut)
    $cardSlide.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $slideUp)
})

function Play-Wav($soundPath) {
    if ($soundPath -and (Test-Path -LiteralPath $soundPath)) {
        try {
            $sp = New-Object System.Media.SoundPlayer($soundPath)
            $sp.Play()
        } catch {}
    }
}

function Show-Notification($payload) {
    $hideTimer.Stop()

    $accent = "#0AC8B9"
    $tagBg  = "#0AC8B9"
    $tagFg  = "#04131C"
    $durMs  = 5800

    switch ($payload.kind) {
        "shiny" {
            $accent = "#FACC15"
            $tagBg  = "#FACC15"
            $tagFg  = "#0B111E"
            $durMs  = 7000
        }
        "resurrected" {
            $accent = "#A855F7"
            $tagBg  = "#A855F7"
            $tagFg  = "#FFFFFF"
            $durMs  = 6200
        }
        "milestone" {
            $accent = "#C084FC"
            $tagBg  = "#A855F7"
            $tagFg  = "#FFFFFF"
            $durMs  = 6800
        }
        "nemesis" {
            $accent = "#E84057"
            $tagBg  = "#E84057"
            $tagFg  = "#FFFFFF"
            $durMs  = 6200
        }
        "champ_ok" {
            $accent = "#10B981"
            $tagBg  = "#10B981"
            $tagFg  = "#04131C"
            $durMs  = 3400
        }
        "champ_warn" {
            $accent = "#E84057"
            $tagBg  = "#E84057"
            $tagFg  = "#FFFFFF"
            $durMs  = 4500
        }
        "nearmiss" {
            $accent = "#F59E0B"
            $tagBg  = "#F59E0B"
            $tagFg  = "#0B111E"
            $durMs  = 3400
        }
        "miss" {
            $accent = "#64748B"
            $tagBg  = "#334155"
            $tagFg  = "#E2E8F0"
            $durMs  = 2400
        }
        default {
            $accent = "#0AC8B9"
            $tagBg  = "#0AC8B9"
            $tagFg  = "#04131C"
            $durMs  = 6000
        }
    }

    if ($payload.durationMs) { $durMs = [int]$payload.durationMs }

    $cardBorder.BorderBrush = $brushConverter.ConvertFromString($accent)
    $iconFrame.BorderBrush  = $brushConverter.ConvertFromString($accent)
    $cardGlow.Color         = $colorConverter.ConvertFromString($accent)
    $tagPill.Background     = $brushConverter.ConvertFromString($tagBg)
    $tagText.Foreground     = $brushConverter.ConvertFromString($tagFg)

    $tagText.Text   = [string]$payload.tag
    $titleText.Text = [string]$payload.title
    $subText.Text   = [string]$payload.subtitle

    if ($payload.iconPath -and (Test-Path -LiteralPath $payload.iconPath)) {
        try {
            $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
            $bmp.BeginInit()
            $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
            $bmp.UriSource = New-Object Uri($payload.iconPath)
            $bmp.EndInit()
            $bmp.Freeze()
            $champIcon.Source = $bmp
            $iconFrame.Visibility = [System.Windows.Visibility]::Visible
        } catch {
            $iconFrame.Visibility = [System.Windows.Visibility]::Collapsed
        }
    } else {
        $iconFrame.Visibility = [System.Windows.Visibility]::Collapsed
    }

    Play-Wav $payload.soundPath

    $alertWindow.Topmost = $false
    $alertWindow.Topmost = $true

    $ease = New-Object System.Windows.Media.Animation.CubicEase
    $ease.EasingMode = [System.Windows.Media.Animation.EasingMode]::EaseOut

    $fadeIn = New-Object System.Windows.Media.Animation.DoubleAnimation(0.0, 1.0, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(260)))
    $slideIn = New-Object System.Windows.Media.Animation.DoubleAnimation(-36.0, 0.0, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(320)))
    $slideIn.EasingFunction = $ease

    $cardBorder.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $fadeIn)
    $cardSlide.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $slideIn)

    $hideTimer.Interval = [TimeSpan]::FromMilliseconds($durMs)
    $hideTimer.Start()
}

function Update-MiniHud($payload) {
    $script:hudServerVisible = [bool]$payload.visible
    if (-not $script:hudServerVisible) {
        $script:hudUserHidden = $false
        Refresh-HudVisibility
        return
    }

    $hudAliveText.Text = "Vivants : " + [string]$payload.aliveCount
    $hudWinsText.Text  = "Palier : " + [string]$payload.winsMod + "/" + [string]$payload.winsStep

    if ($payload.lastLife) {
        $hudLastLifeBanner.Visibility = [System.Windows.Visibility]::Visible
    } else {
        $hudLastLifeBanner.Visibility = [System.Windows.Visibility]::Collapsed
    }

    $hudKillsPanel.Children.Clear()
    $lines = $payload.killLines
    if ($lines -and $lines.Count -gt 0) {
        foreach ($item in $lines) {
            $tb = New-Object System.Windows.Controls.TextBlock
            $tb.Text = [string]$item.text
            $tb.FontFamily = New-Object System.Windows.Media.FontFamily("Segoe UI")
            $tb.FontSize = 11.5
            $tb.FontWeight = [System.Windows.FontWeights]::SemiBold
            $tb.Margin = New-Object System.Windows.Thickness(0, 2, 0, 0)
            $colorHex = "#CBD5E1"
            if ($item.status -eq "shiny") { $colorHex = "#FDE047" }
            elseif ($item.status -eq "captured") { $colorHex = "#0AC8B9" }
            elseif ($item.status -eq "nearmiss") { $colorHex = "#FBBF24" }
            $tb.Foreground = $brushConverter.ConvertFromString($colorHex)
            [void]$hudKillsPanel.Children.Add($tb)
        }
    } else {
        $emptyTb = New-Object System.Windows.Controls.TextBlock
        $emptyTb.Text = "En attente de tes kills..."
        $emptyTb.FontFamily = New-Object System.Windows.Media.FontFamily("Segoe UI")
        $emptyTb.FontSize = 11
        $emptyTb.FontStyle = [System.Windows.FontStyles]::Italic
        $emptyTb.Foreground = $brushConverter.ConvertFromString("#94A3B8")
        [void]$hudKillsPanel.Children.Add($emptyTb)
    }

    Refresh-HudVisibility
}

# Show HUD window silently (its inner Border stays Collapsed until in-game)
$hudWindow.Show()

# Queue fed from background stdin reader thread
$queue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()

$pollTimer = New-Object System.Windows.Threading.DispatcherTimer
$pollTimer.Interval = [TimeSpan]::FromMilliseconds(80)
$pollTimer.Add_Tick({
    $raw = $null
    while ($queue.TryDequeue([ref]$raw)) {
        try {
            $bytes = [Convert]::FromBase64String($raw)
            $json = [System.Text.Encoding]::UTF8.GetString($bytes)
            $obj = $json | ConvertFrom-Json
            if ($obj.cmd -eq "quit") {
                $pollTimer.Stop()
                try { $hudWindow.Close() } catch {}
                $alertWindow.Close()
                return
            } elseif ($obj.cmd -eq "hud") {
                Update-MiniHud $obj
            } elseif ($obj.cmd -eq "sound") {
                Play-Wav $obj.soundPath
            } else {
                Show-Notification $obj
            }
        } catch {}
    }
})
$pollTimer.Start()

# Background PowerShell runspace reading Base64 JSON lines from Node.js stdin
$rs = [RunspaceFactory]::CreateRunspace()
$rs.Open()
$rs.SessionStateProxy.SetVariable("queue", $queue)
$psCmd = [PowerShell]::Create()
$psCmd.Runspace = $rs
[void]$psCmd.AddScript({
    try {
        while ($true) {
            $line = [Console]::In.ReadLine()
            if ($null -eq $line) {
                $quitJson = '{"cmd":"quit"}'
                $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($quitJson))
                $queue.Enqueue($b64)
                break
            }
            if ($line.Trim().Length -gt 0) {
                $queue.Enqueue($line.Trim())
            }
        }
    } catch {}
})
$asyncHandle = $psCmd.BeginInvoke()

[void]$alertWindow.ShowDialog()

try {
    if ($script:alertHwnd -ne [IntPtr]::Zero) {
        [void][NuzlockeOverlayWin32]::UnregisterHotKey($script:alertHwnd, $script:hotkeyId)
    }
} catch {}
try { $hudWindow.Close() } catch {}
try { $psCmd.Dispose(); $rs.Dispose() } catch {}
