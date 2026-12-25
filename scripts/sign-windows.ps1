param([Parameter(Mandatory)][string] $Path, [switch] $VerifyOnly)
$ErrorActionPreference = 'Stop'

if (-not $VerifyOnly) {
    $options = @{
        Endpoint = $env:AZURE_SIGNING_ENDPOINT
        CodeSigningAccountName = $env:AZURE_SIGNING_ACCOUNT
        CertificateProfileName = $env:AZURE_CERTIFICATE_PROFILE
        Files = $Path
        FileDigest = 'SHA256'
        TimestampRfc3161 = 'http://timestamp.acs.microsoft.com'
        TimestampDigest = 'SHA256'
        # Leave only the Azure CLI session from azure/login.
        ExcludeEnvironmentCredential = $true
        ExcludeWorkloadIdentityCredential = $true
        ExcludeManagedIdentityCredential = $true
        ExcludeSharedTokenCacheCredential = $true
        ExcludeVisualStudioCredential = $true
        ExcludeVisualStudioCodeCredential = $true
        ExcludeAzurePowerShellCredential = $true
        ExcludeAzureDeveloperCliCredential = $true
        ExcludeInteractiveBrowserCredential = $true
    }
    Invoke-ArtifactSigning @options
}

$signature = Get-AuthenticodeSignature -LiteralPath $Path
if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate) {
    throw "Expected a trusted, timestamped signature on $Path."
}
$name = $signature.SignerCertificate.GetNameInfo(
    [System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
if ([string]::IsNullOrWhiteSpace($name)) {
    throw "The signed binary $Path has no publisher name."
}
if (-not [string]::IsNullOrWhiteSpace($env:AZURE_SIGNER_NAME) -and $name -cne $env:AZURE_SIGNER_NAME) {
    throw "The certificate name on $Path differs from AZURE_SIGNER_NAME."
}
Write-Output $name
