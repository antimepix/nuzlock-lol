Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

# Win32 helper to make the WPF window 100% click-through & non-focusable (safe above Borderless LoL)
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class NuzlockeOverlayWin32 {
    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TRANSPARENT = 0x00000020;
    public const int WS_EX_TOOLWINDOW = 0x00000080;
    public const int WS_EX_NOACTIVATE = 0x08000000;

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
}
"@

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="LoL Nuzlocke HUD"
        Width="560"
        Height="150"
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
                     Text="Tirage #1 : 2.40% (&lt; 5%)"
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

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)

$cardBorder = $window.FindName("CardBorder")
$cardGlow   = $window.FindName("CardGlow")
$cardSlide  = $window.FindName("CardSlide")
$iconFrame  = $window.FindName("IconFrame")
$champIcon  = $window.FindName("ChampIcon")
$tagPill    = $window.FindName("TagPill")
$tagText    = $window.FindName("TagText")
$titleText  = $window.FindName("TitleText")
$subText    = $window.FindName("SubText")

# Position top-center of primary screen
$screenWidth = [System.Windows.SystemParameters]::PrimaryScreenWidth
$window.Left = [Math]::Floor(($screenWidth - $window.Width) / 2)
$window.Top  = 24

# Apply click-through & no-activate Win32 extended styles
$window.Add_SourceInitialized({
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($window)
    $hwnd = $helper.Handle
    $exStyle = [NuzlockeOverlayWin32]::GetWindowLong($hwnd, [NuzlockeOverlayWin32]::GWL_EXSTYLE)
    $newStyle = $exStyle -bor [NuzlockeOverlayWin32]::WS_EX_TRANSPARENT -bor [NuzlockeOverlayWin32]::WS_EX_TOOLWINDOW -bor [NuzlockeOverlayWin32]::WS_EX_NOACTIVATE
    [void][NuzlockeOverlayWin32]::SetWindowLong($hwnd, [NuzlockeOverlayWin32]::GWL_EXSTYLE, $newStyle)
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

    if ($payload.soundPath -and (Test-Path -LiteralPath $payload.soundPath)) {
        try {
            $sp = New-Object System.Media.SoundPlayer($payload.soundPath)
            $sp.Play()
        } catch {}
    }

    # Keep overlay above any borderless fullscreen game
    $window.Topmost = $false
    $window.Topmost = $true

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

# Queue fed from background stdin reader thread
$queue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()
$shouldExit = $false

$pollTimer = New-Object System.Windows.Threading.DispatcherTimer
$pollTimer.Interval = [TimeSpan]::FromMilliseconds(80)
$pollTimer.Add_Tick({
    if ($script:shouldExit) {
        $pollTimer.Stop()
        $window.Close()
        return
    }
    $raw = $null
    while ($queue.TryDequeue([ref]$raw)) {
        try {
            $bytes = [Convert]::FromBase64String($raw)
            $json = [System.Text.Encoding]::UTF8.GetString($bytes)
            $obj = $json | ConvertFrom-Json
            if ($obj.cmd -eq "quit") {
                $pollTimer.Stop()
                $window.Close()
                return
            }
            Show-Notification $obj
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

[void]$window.ShowDialog()

try { $psCmd.Dispose(); $rs.Dispose() } catch {}
